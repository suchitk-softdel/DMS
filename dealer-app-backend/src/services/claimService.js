import { CLAIM_AGING_DAYS, CLAIM_STAGES, EQUIPMENT_CATEGORIES } from '../constants/domain.js'
import { prisma } from '../db/prisma.js'
import { badRequest } from '../utils/httpError.js'
import { DAY_MS } from '../utils/query.js'
import { logAudit } from './auditLog.js'
import { checkClaimPhotos } from './claimPhotoService.js'
import { publishWarrantyEvent } from './liveEvents.js'

const OPEN_STAGES = ['submitted', 'underReview']

const CLAIM_INCLUDE = {
  product: { select: { id: true, sku: true, name: true, imageUrl: true } },
  customer: { select: { id: true, name: true } },
  photos: { select: { id: true }, orderBy: { createdAt: 'asc' } },
}

const toClaimView = ({ dealerId: _d, productId: _p, customerId: _c, ...claim }, now = new Date()) => ({
  ...claim,
  // Whole days, rounded up (as in Dealer 360): "more than 10 days" never shows as "10d".
  ageDays: Math.max(0, Math.ceil((now - claim.stageChangedAt) / DAY_MS)),
})

// Warranty claims for one dealer (SRS 3.7). The dealer submits and tracks
// claims; the decision (approve, reject, reimburse) is the manufacturer's. `ageDays` is the number of days
// in the current stage, shown on each kanban card (FR-WAR-3).
export async function listClaims(dealerId, { stage }) {
  const rows = await prisma.claim.findMany({
    where: { dealerId, ...(stage && { stage }) },
    orderBy: { filedAt: 'desc' },
    include: CLAIM_INCLUDE,
  })
  const now = new Date()
  return rows.map((row) => toClaimView(row, now))
}

// ---------------------------------------------------------------------------
// Warranty: each product has its own length (Product.warrantyYears, 1 year by
// default), counted from the install date. Change it per product in the
// database; no code change is needed.
// ---------------------------------------------------------------------------

// Claim stages that still block a new claim on the same unit.
const ACTIVE_CLAIM_STAGES = ['submitted', 'underReview', 'approved']
const fmtDate = (date) => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

// Last day the unit is covered: install date + warranty years.
export function warrantyEnd(installDate, years) {
  const end = new Date(installDate)
  end.setUTCFullYear(end.getUTCFullYear() + years)
  return end
}

// Registered units for this dealer, for choosing the unit a claim is for.
// Each unit says until when it is covered and whether it already has an open claim.
// Per product, this dealer's registered units and how many of them can take a
// claim now (warranty not ended, no open claim). For the Submit Claim product list.
// -> [{ productId, registered, claimable }]
export async function registrationCountsByProduct(dealerId, now = new Date()) {
  // Two flat queries: a nested one over every registration is too big for SQLite.
  const [rows, products, open] = await Promise.all([
    prisma.warrantyRegistration.findMany({ where: { dealerId }, select: { id: true, productId: true, installDate: true } }),
    prisma.product.findMany({ select: { id: true, warrantyYears: true } }),
    prisma.claim.findMany({ where: { dealerId, stage: { in: ACTIVE_CLAIM_STAGES } }, select: { registrationId: true } }),
  ])
  const years = new Map(products.map((p) => [p.id, p.warrantyYears]))
  const withOpenClaim = new Set(open.map((c) => c.registrationId))
  const counts = new Map()
  for (const row of rows) {
    const entry = counts.get(row.productId) ?? { productId: row.productId, registered: 0, claimable: 0 }
    entry.registered += 1
    if (warrantyEnd(row.installDate, years.get(row.productId)) >= now && !withOpenClaim.has(row.id)) entry.claimable += 1
    counts.set(row.productId, entry)
  }
  return [...counts.values()]
}

export async function listRegistrations(dealerId, { search, productId, limit }, now = new Date()) {
  const rows = await prisma.warrantyRegistration.findMany({
    where: {
      dealerId,
      ...(productId && { productId }),
      ...(search && {
        OR: [
          { serialNumber: { contains: search } },
          { product: { sku: { contains: search } } },
          { orderId: { contains: search } },
          { proposalId: { contains: search } },
        ],
      }),
    },
    orderBy: { installDate: 'desc' },
    take: limit,
    select: {
      id: true,
      serialNumber: true,
      orderId: true,
      proposalId: true, // units installed for a customer on a proposal
      customer: { select: { name: true } },
      installDate: true,
      product: { select: { id: true, sku: true, name: true, imageUrl: true, unitPrice: true, warrantyYears: true } },
      claims: { where: { stage: { in: ACTIVE_CLAIM_STAGES } }, select: { id: true }, take: 1 },
    },
  })
  return rows.map(({ claims, ...row }) => {
    const warrantyUntil = warrantyEnd(row.installDate, row.product.warrantyYears)
    return { ...row, warrantyUntil, expired: warrantyUntil < now, openClaimId: claims[0]?.id ?? null }
  })
}

// Equipment units of fulfilled orders that are not registered yet: what the
// dealer can pick in "Register Warranty". One row per order line.
// -> [{ orderItemId, orderId, fulfilledAt, product, quantity, registered }]
export async function listUnregisteredUnits(dealerId) {
  const lines = await prisma.orderItem.findMany({
    where: {
      order: { dealerId, type: 'order', status: 'fulfilled' },
      product: { category: { in: [...EQUIPMENT_CATEGORIES] } },
    },
    orderBy: { order: { updatedAt: 'desc' } },
    select: {
      id: true,
      quantity: true,
      order: { select: { id: true, updatedAt: true } },
      product: { select: { id: true, sku: true, name: true, imageUrl: true, warrantyYears: true } },
      _count: { select: { registrations: true } },
    },
  })
  return lines
    .filter((line) => line._count.registrations < line.quantity)
    .map((line) => ({
      orderItemId: line.id,
      orderId: line.order.id,
      fulfilledAt: line.order.updatedAt,
      product: line.product,
      quantity: line.quantity,
      registered: line._count.registrations,
    }))
}

// A serial number as printed on the unit's nameplate: 4 to 30 letters, digits
// or dashes. Stored in capitals without spaces around it, so "ac-78 " and
// "AC-78" are the same unit.
export const SERIAL_PATTERN = /^[A-Z0-9][A-Z0-9-]{3,29}$/
export const normalizeSerial = (value) => String(value ?? '').trim().toUpperCase()

// Registers one installed unit (FR-WAR-1). The dealer types the serial number
// from the unit's nameplate; it must be unique across all registrations. The
// install date is the day of registration (today), and the warranty runs from
// that date. input: { orderItemId, serialNumber }
export async function registerWarranty(user, input, now = new Date()) {
  const serialNumber = normalizeSerial(input.serialNumber)
  if (!SERIAL_PATTERN.test(serialNumber)) {
    throw badRequest('Enter the serial number from the unit\'s nameplate: 4 to 30 letters, digits or dashes.')
  }
  const line = await prisma.orderItem.findFirst({
    where: { id: input.orderItemId, order: { dealerId: user.dealerId } },
    include: {
      order: { select: { id: true, type: true, status: true, updatedAt: true, customerId: true } },
      product: { select: { sku: true, category: true } },
      _count: { select: { registrations: true } },
    },
  })
  if (!line) throw badRequest('Order line not found for this dealership.')
  if (line.order.type !== 'order' || line.order.status !== 'fulfilled') {
    throw badRequest(`Order ${line.order.id} is not fulfilled yet. Units can be registered once the order is fulfilled.`)
  }
  if (!EQUIPMENT_CATEGORIES.includes(line.product.category)) {
    throw badRequest(`${line.product.sku} is not serialised equipment, so it has no warranty registration.`)
  }
  if (line._count.registrations >= line.quantity) {
    throw badRequest(`All ${line.quantity} units of ${line.product.sku} on ${line.order.id} are already registered.`)
  }

  // Install date = today (not editable).
  const installDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))

  // One unit, one registration: the serial number must not be registered yet.
  const taken = await prisma.warrantyRegistration.findUnique({ where: { serialNumber }, select: { id: true } })
  if (taken) throw badRequest(`Serial number ${serialNumber} is already registered.`)

  let registration
  try {
    registration = await prisma.warrantyRegistration.create({
      data: {
        id: `wr-${serialNumber}`,
        dealerId: user.dealerId,
        orderId: line.order.id,
        orderItemId: line.id,
        productId: line.productId,
        customerId: line.order.customerId,
        serialNumber,
        installDate,
        createdAt: now,
      },
      select: { id: true, serialNumber: true, orderId: true, installDate: true, product: { select: { id: true, sku: true, name: true, imageUrl: true, warrantyYears: true } } },
    })
  } catch (error) {
    // Registered by someone else at the same moment (unique serial number).
    if (error.code === 'P2002') throw badRequest(`Serial number ${serialNumber} is already registered.`)
    throw error
  }
  await logAudit({ userId: user.id, action: 'warranty.register', entity: 'WarrantyRegistration', entityId: registration.id, details: { serialNumber: registration.serialNumber } })
  publishWarrantyEvent({ action: 'registration.created', dealerId: user.dealerId, id: registration.serialNumber, by: user.id })
  return { ...registration, warrantyUntil: warrantyEnd(installDate, registration.product.warrantyYears) }
}

// Files a claim against a registered unit. Product, customer and order all
// come from the registration, so the claim is always linked correctly.
// Refused when the warranty has expired, when the unit already has an open
// claim, when the amount is more than the product's price, or without proof
// (1 to 5 photos uploaded first, see claimPhotoService).
// input: { registrationId, amount, description, photoIds }
export async function createClaim(user, input) {
  const registration = await prisma.warrantyRegistration.findFirst({
    where: { id: input.registrationId, dealerId: user.dealerId },
    include: { product: { select: { sku: true, unitPrice: true, warrantyYears: true } } },
  })
  if (!registration) throw badRequest('Registered unit not found for this dealership.')

  const years = registration.product.warrantyYears
  const until = warrantyEnd(registration.installDate, years)
  if (until < new Date()) {
    throw badRequest(
      `The warranty for ${registration.serialNumber} expired on ${fmtDate(until)} (${years}-year warranty from install on ${fmtDate(registration.installDate)}). A claim can't be submitted.`,
    )
  }

  if (input.amount > registration.product.unitPrice) {
    throw badRequest(
      `Claim amount can't be more than the price of ${registration.product.sku} ($${registration.product.unitPrice.toLocaleString('en-US')}).`,
    )
  }

  const open = await prisma.claim.findFirst({
    where: { registrationId: registration.id, stage: { in: ACTIVE_CLAIM_STAGES } },
  })
  if (open) throw badRequest(`Unit ${registration.serialNumber} already has an open claim (${open.id}).`)

  // Proof: 1 to 5 photos this dealer uploaded and no claim uses yet.
  const photoIds = await checkClaimPhotos(user.dealerId, input.photoIds ?? [])

  const [{ maxSeq }] = await prisma.$queryRaw`
    SELECT MAX(CAST(substr(id, 5) AS INTEGER)) AS maxSeq FROM "Claim"`
  const now = new Date()
  const claim = await prisma.claim.create({
    data: {
      photos: { connect: photoIds.map((id) => ({ id })) },
      id: `CLM-${Number(maxSeq ?? 20000) + 1}`,
      dealerId: user.dealerId,
      registrationId: registration.id,
      orderId: registration.orderId,
      productId: registration.productId,
      customerId: registration.customerId,
      serialNumber: registration.serialNumber,
      amount: Math.round(input.amount * 100) / 100,
      description: input.description,
      stage: 'submitted',
      filedAt: now,
      stageChangedAt: now,
    },
    include: CLAIM_INCLUDE,
  })

  await logAudit({ userId: user.id, action: 'claim.submit', entity: 'Claim', entityId: claim.id, details: { amount: claim.amount } })
  publishWarrantyEvent({ action: 'claim.submitted', dealerId: user.dealerId, id: claim.id, by: user.id })
  return toClaimView(claim, now)
}

// Summary tiles for the Warranty board (FR-WAR-4). Resolution time and
// approval rate use claims decided in the last 12 months, so old history does
// not hide recent changes.
//   openClaims: Submitted + Under Review; aging: of those, more than 10 days in the stage
//   avgResolutionDays: average days from filing to the decision (approved, reimbursed or rejected)
//   approvalRate: approved or reimbursed / all decided claims (0..1)
export async function getClaimsSummary(dealerId, now = new Date()) {
  const yearAgo = new Date(now)
  yearAgo.setUTCFullYear(yearAgo.getUTCFullYear() - 1)
  const agingBefore = new Date(now.getTime() - CLAIM_AGING_DAYS * DAY_MS)
  const [groups, aging, decided] = await Promise.all([
    prisma.claim.groupBy({ by: ['stage'], where: { dealerId }, _count: { _all: true } }),
    prisma.claim.count({ where: { dealerId, stage: { in: OPEN_STAGES }, stageChangedAt: { lt: agingBefore } } }),
    prisma.claim.findMany({
      where: { dealerId, stage: { in: ['approved', 'reimbursed', 'rejected'] }, resolvedAt: { gte: yearAgo, lte: now } },
      select: { stage: true, filedAt: true, resolvedAt: true },
    }),
  ])
  const counts = Object.fromEntries(CLAIM_STAGES.map((stage) => [stage, 0]))
  for (const g of groups) counts[g.stage] = g._count._all
  const approved = decided.filter((c) => c.stage !== 'rejected').length
  const days = decided.reduce((sum, c) => sum + (c.resolvedAt - c.filedAt) / DAY_MS, 0)

  return {
    counts,
    openClaims: counts.submitted + counts.underReview,
    aging,
    agingDays: CLAIM_AGING_DAYS,
    decided: decided.length,
    rejected: decided.length - approved,
    avgResolutionDays: decided.length ? Math.round((days / decided.length) * 10) / 10 : null,
    approvalRate: decided.length ? Math.round((approved / decided.length) * 1000) / 1000 : null,
  }
}
