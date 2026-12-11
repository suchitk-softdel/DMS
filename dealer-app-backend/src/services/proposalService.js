import { randomUUID } from 'node:crypto'
import { EQUIPMENT_CATEGORIES } from '../constants/domain.js'
import { prisma } from '../db/prisma.js'
import { badRequest, HttpError, notFound } from '../utils/httpError.js'
import { DAY_MS } from '../utils/query.js'
import { refreshDealerAggregates } from './aggregationService.js'
import { logAudit } from './auditLog.js'
import { normalizeSerial, SERIAL_PATTERN, warrantyEnd } from './claimService.js'
import { publishWarrantyEvent } from './liveEvents.js'

// Customer proposals: what the dealer offers its customer for their
// requirement. The customer is not an app user; the dealer records the
// requirement and the customer's answer (by phone, email or visit).
//
//   draft -> sent -> accepted -> installed
//                 -> rejected
//                 -> changes requested: back to draft (revision + 1), then sent again
//                 -> expired (no answer within VALID_DAYS of sending)
//   draft, sent or accepted -> cancelled
//
// Stock only goes down when the job is marked installed. Until then the units
// of accepted proposals are "promised": shown next to stock so the dealer
// doesn't offer the same units to two customers. Marking it installed also
// records the sale (revenue) and registers the warranty of every equipment
// unit by its serial number, from the install date.

export const PROPOSAL_STATUSES = Object.freeze(['draft', 'sent', 'accepted', 'rejected', 'expired', 'installed', 'cancelled'])
export const CUSTOMER_TYPES = Object.freeze(['residential', 'commercial'])
export const VALID_DAYS = 30
const CLOSED = ['rejected', 'expired', 'cancelled']

const round2 = (value) => Math.round(value * 100) / 100
const isEquipment = (product) => EQUIPMENT_CATEGORIES.includes(product.category)
const startOfDay = (date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))

const PRODUCT_SELECT = { id: true, sku: true, name: true, imageUrl: true, category: true, unitPrice: true, warrantyYears: true }
const PROPOSAL_INCLUDE = {
  customer: { select: { id: true, name: true, type: true, city: true, phone: true } },
  createdBy: { select: { name: true } },
  items: { orderBy: { id: 'asc' }, include: { product: { select: PRODUCT_SELECT } } },
  registrations: { orderBy: { serialNumber: 'asc' }, select: { id: true, serialNumber: true, proposalItemId: true, installDate: true } },
}

const toView = ({ dealerId: _d, customerId: _c, createdById: _u, items, registrations, ...proposal }) => ({
  ...proposal,
  items: items.map(({ proposalId: _p, productId: _pr, ...item }) => ({
    ...item,
    amount: round2(item.quantity * item.unitPrice),
    equipment: isEquipment(item.product),
  })),
  registrations: registrations.map((r) => ({ ...r })),
})

// Proposals still "sent" after their validity date become expired. Run before
// every read or change, so the status is always current.
async function expireProposals(dealerId, now = new Date()) {
  await prisma.proposal.updateMany({
    where: { dealerId, status: 'sent', validUntil: { lt: now } },
    data: { status: 'expired' },
  })
}

// Units of each product promised on accepted proposals (not installed yet).
// -> Map(productId -> units)
async function promisedUnits(dealerId, excludeProposalId = null) {
  const rows = await prisma.proposalItem.groupBy({
    by: ['productId'],
    where: { proposal: { dealerId, status: 'accepted', ...(excludeProposalId && { id: { not: excludeProposalId } }) } },
    _sum: { quantity: true },
  })
  return new Map(rows.map((r) => [r.productId, r._sum.quantity ?? 0]))
}

// Products to pick on a proposal, each with this dealer's stock, units
// promised on accepted proposals and what is free to offer (stock - promised).
// Products without stock can still be offered; the dealer orders them from the
// manufacturer before installing.
export async function getProposalProducts(dealerId) {
  const [products, stock, promised] = await Promise.all([
    prisma.product.findMany({ orderBy: [{ category: 'asc' }, { sku: 'asc' }], select: PRODUCT_SELECT }),
    prisma.inventory.findMany({ where: { dealerId }, select: { productId: true, onHand: true, onOrder: true } }),
    promisedUnits(dealerId),
  ])
  const stockOf = new Map(stock.map((s) => [s.productId, s]))
  return products.map((p) => {
    const onHand = stockOf.get(p.id)?.onHand ?? 0
    const promisedQty = promised.get(p.id) ?? 0
    return {
      productId: p.id,
      sku: p.sku,
      name: p.name,
      imageUrl: p.imageUrl,
      category: p.category,
      basePrice: p.unitPrice,
      warrantyYears: p.warrantyYears,
      equipment: isEquipment(p),
      onHand,
      onOrder: stockOf.get(p.id)?.onOrder ?? 0,
      promised: promisedQty,
      free: onHand - promisedQty,
    }
  })
}

// The proposals list with counts per status for the tiles.
export async function listProposals(dealerId, { status, search } = {}) {
  await expireProposals(dealerId)
  const where = {
    dealerId,
    ...(status === 'closed' ? { status: { in: CLOSED } } : status && { status }),
    ...(search && { OR: [{ id: { contains: search } }, { customer: { name: { contains: search } } }, { requirement: { contains: search } }] }),
  }
  const [rows, groups, promised] = await Promise.all([
    prisma.proposal.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      take: 200,
      include: {
        customer: { select: { id: true, name: true, city: true } },
        items: { select: { quantity: true } },
      },
    }),
    prisma.proposal.groupBy({ by: ['status'], where: { dealerId }, _count: { _all: true }, _sum: { total: true } }),
    promisedUnits(dealerId),
  ])
  const counts = Object.fromEntries(PROPOSAL_STATUSES.map((s) => [s, 0]))
  const value = Object.fromEntries(PROPOSAL_STATUSES.map((s) => [s, 0]))
  for (const g of groups) {
    counts[g.status] = g._count._all
    value[g.status] = round2(g._sum.total ?? 0)
  }
  return {
    proposals: rows.map(({ dealerId: _d, customerId: _c, createdById: _u, items, ...p }) => ({
      ...p,
      units: items.reduce((sum, i) => sum + i.quantity, 0),
      lines: items.length,
    })),
    counts: { ...counts, closed: CLOSED.reduce((sum, s) => sum + counts[s], 0) },
    value,
    promisedUnits: [...promised.values()].reduce((a, b) => a + b, 0),
    validDays: VALID_DAYS,
  }
}

export async function getProposal(dealerId, id) {
  await expireProposals(dealerId)
  const row = await prisma.proposal.findFirst({ where: { id, dealerId }, include: PROPOSAL_INCLUDE })
  return row ? toView(row) : null
}

async function loadProposal(user, id) {
  await expireProposals(user.dealerId)
  const row = await prisma.proposal.findFirst({ where: { id, dealerId: user.dealerId }, include: PROPOSAL_INCLUDE })
  if (!row) throw notFound('Proposal not found.')
  return row
}

function requireStatus(proposal, allowed, action) {
  if (!allowed.includes(proposal.status)) {
    throw badRequest(`Proposal ${proposal.id} is ${proposal.status}, so it can't be ${action}.`)
  }
}

// Checks the lines: known products, each product once, the selling price
// above the base price (as on Place Orders). -> [{ productId, quantity, unitPrice }]
async function checkItems(items) {
  const ids = items.map((i) => i.productId)
  if (new Set(ids).size !== ids.length) throw badRequest('Each product can be on the proposal only once. Change its quantity instead.')
  const products = await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, sku: true, unitPrice: true } })
  const byId = new Map(products.map((p) => [p.id, p]))
  return items.map((item) => {
    const product = byId.get(item.productId)
    if (!product) throw badRequest(`Product ${item.productId} not found.`)
    if (!(item.unitPrice > product.unitPrice)) {
      throw badRequest(`Price of ${product.sku} must be higher than its base price ($${product.unitPrice.toFixed(2)}).`)
    }
    return { productId: product.id, quantity: item.quantity, unitPrice: round2(item.unitPrice) }
  })
}

const totalOf = (items) => round2(items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0))

// An existing customer of this dealer ({ id }) or a new one
// ({ name, type, city, phone? }). A new customer with the same name and city
// as an existing one is the same customer.
async function resolveCustomer(dealerId, input) {
  if (input.id) {
    const customer = await prisma.customer.findFirst({ where: { id: input.id, dealerId }, select: { id: true } })
    if (!customer) throw badRequest('Customer not found for this dealership.')
    if (input.phone) await prisma.customer.update({ where: { id: customer.id }, data: { phone: input.phone } })
    return customer.id
  }
  const same = await prisma.customer.findFirst({ where: { dealerId, name: input.name, city: input.city }, select: { id: true } })
  if (same) {
    if (input.phone) await prisma.customer.update({ where: { id: same.id }, data: { phone: input.phone } })
    return same.id
  }
  const created = await prisma.customer.create({
    data: { id: `c-${randomUUID().slice(0, 8)}`, dealerId, name: input.name, type: input.type, city: input.city, phone: input.phone ?? null },
    select: { id: true },
  })
  return created.id
}

async function nextProposalId(tx) {
  const [{ maxSeq }] = await tx.$queryRaw`SELECT MAX(CAST(substr(id, 5) AS INTEGER)) AS maxSeq FROM "Proposal"`
  return `PRP-${Number(maxSeq ?? 1000) + 1}`
}

// New proposal, saved as a draft.
// input: { customer: { id } | { name, type, city, phone? }, requirement, items: [{ productId, quantity, unitPrice }] }
export async function createProposal(user, input) {
  const items = await checkItems(input.items)
  const customerId = await resolveCustomer(user.dealerId, input.customer)
  const proposal = await prisma.$transaction(async (tx) =>
    tx.proposal.create({
      data: {
        id: await nextProposalId(tx),
        dealerId: user.dealerId,
        customerId,
        createdById: user.id,
        requirement: input.requirement,
        status: 'draft',
        total: totalOf(items),
        items: { create: items },
      },
      include: PROPOSAL_INCLUDE,
    }),
  )
  await logAudit({ userId: user.id, action: 'proposal.create', entity: 'Proposal', entityId: proposal.id, details: { total: proposal.total } })
  return toView(proposal)
}

// Changes a draft: requirement and lines (e.g. after the customer asked for changes).
export async function updateProposal(user, id, input) {
  const current = await loadProposal(user, id)
  requireStatus(current, ['draft'], 'edited (only drafts can be changed)')
  const items = await checkItems(input.items)
  const proposal = await prisma.proposal.update({
    where: { id },
    data: {
      requirement: input.requirement,
      total: totalOf(items),
      items: { deleteMany: {}, create: items },
    },
    include: PROPOSAL_INCLUDE,
  })
  await logAudit({ userId: user.id, action: 'proposal.update', entity: 'Proposal', entityId: id, details: { total: proposal.total, revision: proposal.revision } })
  return toView(proposal)
}

// Draft -> sent: shared with the customer, valid for VALID_DAYS.
export async function sendProposal(user, id, now = new Date()) {
  const current = await loadProposal(user, id)
  requireStatus(current, ['draft'], 'sent')
  const proposal = await prisma.proposal.update({
    where: { id },
    data: { status: 'sent', sentAt: now, validUntil: new Date(now.getTime() + VALID_DAYS * DAY_MS) },
    include: PROPOSAL_INCLUDE,
  })
  await logAudit({ userId: user.id, action: 'proposal.send', entity: 'Proposal', entityId: id, details: { revision: proposal.revision } })
  return toView(proposal)
}

// The customer's answer to a sent proposal, recorded by the dealer.
//   accepted - the customer said yes (stock is not touched yet)
//   rejected - needs the reason
//   changes  - needs what the customer wants changed; back to draft, revision + 1
export async function decideProposal(user, id, decision, note, now = new Date()) {
  const current = await loadProposal(user, id)
  requireStatus(current, ['sent'], decision === 'changes' ? 'changed' : decision)
  if ((decision === 'rejected' || decision === 'changes') && !note) {
    throw badRequest(decision === 'rejected' ? 'Enter the reason the customer gave.' : 'Enter what the customer wants changed.')
  }
  const data =
    decision === 'accepted'
      ? { status: 'accepted', decidedAt: now, changeRequest: null }
      : decision === 'rejected'
        ? { status: 'rejected', decidedAt: now, rejectionReason: note }
        : { status: 'draft', changeRequest: note, revision: { increment: 1 }, sentAt: null, validUntil: null }
  const proposal = await prisma.proposal.update({ where: { id }, data, include: PROPOSAL_INCLUDE })
  await logAudit({ userId: user.id, action: `proposal.${decision}`, entity: 'Proposal', entityId: id, details: note ? { note } : null })
  return toView(proposal)
}

// Stops a proposal that is a draft, sent or accepted (not installed yet).
// Nothing was taken off stock, so nothing goes back.
export async function cancelProposal(user, id, reason) {
  const current = await loadProposal(user, id)
  requireStatus(current, ['draft', 'sent', 'accepted'], 'cancelled')
  const proposal = await prisma.proposal.update({ where: { id }, data: { status: 'cancelled', cancelReason: reason }, include: PROPOSAL_INCLUDE })
  await logAudit({ userId: user.id, action: 'proposal.cancel', entity: 'Proposal', entityId: id, details: { reason } })
  return toView(proposal)
}

// Accepted -> installed. input: { installDate: Date (UTC midnight), serials: [{ itemId, serialNumbers: [...] }] }
//   - every equipment line needs one serial number per unit (from the
//     nameplate); other lines need none
//   - serial numbers must be new (not registered yet) and not repeated
//   - the stock must cover every line; stock goes down by the quantities
//   - the sale is recorded (revenue) and each equipment unit's warranty is
//     registered from the install date
export async function installProposal(user, id, input, now = new Date()) {
  const proposal = await loadProposal(user, id)
  requireStatus(proposal, ['accepted'], 'marked installed')

  const installDate = input.installDate
  const today = startOfDay(now)
  if (installDate > today) throw badRequest('The install date can\'t be in the future.')
  if (proposal.decidedAt && installDate < startOfDay(proposal.decidedAt)) {
    throw badRequest('The install date can\'t be before the customer accepted the proposal.')
  }

  // Serial numbers per line.
  const given = new Map()
  for (const entry of input.serials) {
    if (given.has(entry.itemId)) throw badRequest('Each line can be listed only once.')
    given.set(entry.itemId, entry.serialNumbers.map(normalizeSerial))
  }
  for (const itemId of given.keys()) {
    if (!proposal.items.some((item) => item.id === itemId)) throw badRequest(`Line ${itemId} is not on proposal ${id}.`)
  }
  const units = []
  for (const item of proposal.items) {
    const serials = given.get(item.id) ?? []
    if (!isEquipment(item.product)) {
      if (serials.length) throw badRequest(`${item.product.sku} is not serialised equipment, so it has no serial numbers.`)
      continue
    }
    if (serials.length !== item.quantity) {
      throw badRequest(`Enter ${item.quantity} serial ${item.quantity === 1 ? 'number' : 'numbers'} for ${item.product.sku} (one per unit).`)
    }
    for (const serialNumber of serials) {
      if (!SERIAL_PATTERN.test(serialNumber)) {
        throw badRequest(`"${serialNumber}" is not a valid serial number: 4 to 30 letters, digits or dashes.`)
      }
      units.push({ item, serialNumber })
    }
  }
  const serialList = units.map((u) => u.serialNumber)
  const repeated = serialList.find((s, i) => serialList.indexOf(s) !== i)
  if (repeated) throw badRequest(`Serial number ${repeated} is entered more than once.`)
  if (serialList.length) {
    const taken = await prisma.warrantyRegistration.findFirst({ where: { serialNumber: { in: serialList } }, select: { serialNumber: true } })
    if (taken) throw badRequest(`Serial number ${taken.serialNumber} is already registered.`)
  }

  // Stock check first, for a clear message (checked again in the transaction).
  const stock = await prisma.inventory.findMany({
    where: { dealerId: user.dealerId, productId: { in: proposal.items.map((i) => i.productId) } },
    select: { productId: true, onHand: true },
  })
  const onHand = new Map(stock.map((s) => [s.productId, s.onHand]))
  for (const item of proposal.items) {
    const have = onHand.get(item.productId) ?? 0
    if (have < item.quantity) {
      throw badRequest(`Only ${have} of ${item.product.sku} in stock, ${item.quantity} needed. Order it from the manufacturer first.`)
    }
  }

  try {
    await prisma.$transaction(async (tx) => {
      for (const item of proposal.items) {
        // Only take the units if they are still there.
        const taken = await tx.inventory.updateMany({
          where: { dealerId: user.dealerId, productId: item.productId, onHand: { gte: item.quantity } },
          data: { onHand: { decrement: item.quantity }, updatedAt: now },
        })
        if (taken.count === 0) throw new HttpError(409, `The stock of ${item.product.sku} changed. Please try again.`)
        await tx.dealerSale.create({
          data: {
            dealerId: user.dealerId,
            productId: item.productId,
            quantity: item.quantity,
            basePrice: item.product.unitPrice,
            sellingPrice: item.unitPrice,
            soldById: user.id,
            proposalId: id,
            createdAt: now,
          },
        })
      }
      for (const { item, serialNumber } of units) {
        await tx.warrantyRegistration.create({
          data: {
            id: `wr-${serialNumber}`,
            dealerId: user.dealerId,
            proposalId: id,
            proposalItemId: item.id,
            productId: item.productId,
            customerId: proposal.customerId,
            serialNumber,
            installDate,
            createdAt: now,
          },
        })
      }
      await tx.proposal.update({ where: { id }, data: { status: 'installed', installedAt: installDate } })
    })
  } catch (error) {
    // Registered by someone else at the same moment (unique serial number).
    if (error.code === 'P2002') throw badRequest('One of the serial numbers was just registered. Check them and try again.')
    throw error
  }

  // Revenue figures include the sale straight away.
  await refreshDealerAggregates(user.dealerId)
  await logAudit({
    userId: user.id,
    action: 'proposal.install',
    entity: 'Proposal',
    entityId: id,
    details: { installDate: installDate.toISOString().slice(0, 10), serials: serialList },
  })
  if (units.length) publishWarrantyEvent({ action: 'registration.created', dealerId: user.dealerId, id, by: user.id })

  const installed = await getProposal(user.dealerId, id)
  return {
    ...installed,
    registrations: installed.registrations.map((r) => {
      const item = installed.items.find((i) => i.id === r.proposalItemId)
      return { ...r, warrantyUntil: warrantyEnd(r.installDate, item.product.warrantyYears) }
    }),
  }
}
