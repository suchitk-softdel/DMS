import { CLAIM_AGING_DAYS, CLAIM_STAGES, CLAIM_TRANSITIONS } from '../constants/domain.js'
import { prisma } from '../db/prisma.js'
import { badRequest, HttpError, notFound } from '../utils/httpError.js'
import { DAY_MS } from '../utils/query.js'
import { logAudit } from './auditLog.js'
import { warrantyEnd } from './claimService.js'
import { publishWarrantyEvent } from './liveEvents.js'

// Warranty Management (manufacturer login): the claims of the manufacturer's
// dealer network, and the decisions on them. A claim moves forward only
// (CLAIM_TRANSITIONS): submitted -> under review -> approved or rejected
// (with a reason the dealer sees) -> reimbursed (once paid).
//
// Every query is limited to dealers of user.manufacturerId.

const networkWhere = (manufacturerId) => ({ dealer: { manufacturerId } })
const WAITING = ['submitted', 'underReview']
const round2 = (value) => Math.round(value * 100) / 100
// Whole days in the current stage, rounded up (as on the dealer's claims board).
const ageDays = (stageChangedAt, now) => Math.max(0, Math.ceil((now - stageChangedAt) / DAY_MS))

const CLAIM_SELECT = {
  id: true,
  stage: true,
  amount: true,
  serialNumber: true,
  filedAt: true,
  stageChangedAt: true,
  resolvedAt: true,
  dealer: { select: { id: true, name: true, city: true, state: true } },
  product: { select: { id: true, sku: true, name: true, imageUrl: true } },
}

const toRow = (claim, now) => ({ ...claim, ageDays: ageDays(claim.stageChangedAt, now) })

// -> { counts: { submitted, underReview, approved, reimbursed, rejected }, waiting, aging, agingDays,
//      toReimburse: { count, value }, decided, approvalRate (0..1 | null), dealers: [{ id, name }] }
export async function getClaimDeskSummary(user, now = new Date()) {
  const where = networkWhere(user.manufacturerId)
  const agingBefore = new Date(now.getTime() - CLAIM_AGING_DAYS * DAY_MS)
  const [groups, aging, toReimburse, dealers] = await Promise.all([
    prisma.claim.groupBy({ by: ['stage'], where, _count: { _all: true } }),
    prisma.claim.count({ where: { ...where, stage: { in: WAITING }, stageChangedAt: { lt: agingBefore } } }),
    prisma.claim.aggregate({ where: { ...where, stage: 'approved' }, _count: { _all: true }, _sum: { amount: true } }),
    prisma.dealer.findMany({ where: { manufacturerId: user.manufacturerId }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  ])
  const counts = Object.fromEntries(CLAIM_STAGES.map((stage) => [stage, groups.find((g) => g.stage === stage)?._count._all ?? 0]))
  // Approval rate: of all claims decided so far, the share approved (approved or already paid).
  const approved = counts.approved + counts.reimbursed
  const decided = approved + counts.rejected
  return {
    counts,
    waiting: counts.submitted + counts.underReview,
    aging,
    agingDays: CLAIM_AGING_DAYS,
    toReimburse: { count: toReimburse._count._all, value: round2(toReimburse._sum.amount ?? 0) },
    decided,
    approvalRate: decided ? approved / decided : null,
    dealers,
  }
}

// ?stage, dealerId, search (claim ID, serial number, dealer or SKU), limit, offset.
// Waiting stages: the longest-waiting first; the others: the latest change first.
export async function listNetworkClaims(user, { stage, dealerId, search, limit, offset }, now = new Date()) {
  const where = {
    ...networkWhere(user.manufacturerId),
    ...(stage && { stage }),
    ...(dealerId && { dealerId }),
    ...(search && {
      OR: [
        { id: { contains: search } },
        { serialNumber: { contains: search } },
        { dealer: { name: { contains: search } } },
        { product: { sku: { contains: search } } },
      ],
    }),
  }
  const orderBy = WAITING.includes(stage) ? { stageChangedAt: 'asc' } : { stageChangedAt: 'desc' }
  const [total, rows] = await Promise.all([
    prisma.claim.count({ where }),
    prisma.claim.findMany({ where, orderBy, take: limit, skip: offset, select: CLAIM_SELECT }),
  ])
  return { total, items: rows.map((row) => toRow(row, now)) }
}

// One claim with everything needed to decide it, or null.
export async function getNetworkClaim(user, claimId, now = new Date()) {
  const claim = await prisma.claim.findFirst({
    where: { id: claimId, ...networkWhere(user.manufacturerId) },
    select: {
      ...CLAIM_SELECT,
      description: true,
      rejectionReason: true,
      orderId: true,
      product: { select: { id: true, sku: true, name: true, imageUrl: true, unitPrice: true, warrantyYears: true } },
      registration: { select: { installDate: true } },
      photos: { select: { id: true }, orderBy: { createdAt: 'asc' } },
    },
  })
  if (!claim) return null
  const { registration, ...rest } = claim
  const until = registration ? warrantyEnd(registration.installDate, claim.product.warrantyYears) : null
  return {
    ...toRow(rest, now),
    installDate: registration?.installDate ?? null,
    warrantyUntil: until,
    // The claim's warranty was valid on the day it was filed.
    coveredWhenFiled: until ? claim.filedAt <= until : null,
    nextStages: CLAIM_TRANSITIONS[claim.stage],
  }
}

// Moves a claim one step forward. to: a stage allowed by CLAIM_TRANSITIONS;
// rejecting needs a reason. Fails with 409 when someone else moved it first.
export async function moveClaim(user, claimId, { to, reason = null }) {
  const claim = await prisma.claim.findFirst({ where: { id: claimId, ...networkWhere(user.manufacturerId) }, select: { id: true, stage: true, dealerId: true } })
  if (!claim) throw notFound('Claim not found.')
  if (!CLAIM_TRANSITIONS[claim.stage].includes(to)) {
    throw badRequest(`Claim ${claim.id} is ${claim.stage}; it can't move to ${to}.`)
  }
  if (to === 'rejected' && !reason) throw badRequest('A reason is needed to reject a claim.')

  const now = new Date()
  const result = await prisma.claim.updateMany({
    where: { id: claim.id, stage: claim.stage },
    data: {
      stage: to,
      stageChangedAt: now,
      // Rejected and reimbursed close the claim.
      ...((to === 'rejected' || to === 'reimbursed') && { resolvedAt: now }),
      ...(to === 'rejected' && { rejectionReason: reason }),
    },
  })
  if (result.count === 0) throw new HttpError(409, `Claim ${claim.id} was changed by someone else. Refresh and try again.`)

  await logAudit({ userId: user.id, action: 'claim.stage', entity: 'Claim', entityId: claim.id, details: { from: claim.stage, to, ...(reason && { reason }) } })
  publishWarrantyEvent({ action: 'claim.updated', dealerId: claim.dealerId, id: claim.id, by: user.id })
  return getNetworkClaim(user, claim.id, now)
}
