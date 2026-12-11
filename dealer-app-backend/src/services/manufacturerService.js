import { prisma } from '../db/prisma.js'
import { DAY_MS } from '../utils/query.js'
import { badRequest, notFound } from '../utils/httpError.js'
import { logAudit } from './auditLog.js'

// Manufacturer order desk (Order Approvals). Dealers send orders to the
// manufacturer; the manufacturer approves or rejects them with a reason, and
// the dealer then fulfils (installs) the approved ones.
//
// A manufacturer user sees the orders of its own dealer network only; every
// query below is limited to dealers of user.manufacturerId.

// Queues of the Order Approvals page.
//   pending: requests waiting for approval; approved: quoted, waiting for the
//   dealer; accepted: the dealer accepted the quote; closed: rejected by the
//   manufacturer or declined by the dealer; fulfilled: installed by the dealer.
export const APPROVAL_QUEUES = Object.freeze(['pending', 'approved', 'accepted', 'closed', 'fulfilled'])
const QUEUE_STATUS = {
  pending: 'submitted',
  approved: 'approved',
  // The order flow ends at Accepted; older orders marked fulfilled are listed here too.
  accepted: { in: ['accepted', 'fulfilled'] },
  closed: { in: ['rejected', 'declined'] },
  fulfilled: 'fulfilled',
}
const RECENT_DAYS = 30

const networkWhere = (manufacturerId) => ({ type: 'order', dealer: { manufacturerId } })
const round2 = (value) => Math.round(value * 100) / 100

const orderSelect = {
  id: true,
  status: true,
  total: true,
  createdAt: true,
  updatedAt: true,
  reviewedAt: true,
  rejectionReason: true,
  quoteNote: true,
  expectedDelivery: true,
  dealerRespondedAt: true,
  declineReason: true,
  dealer: { select: { id: true, name: true, city: true, state: true, tier: true } },
  customer: { select: { name: true, type: true } },
  _count: { select: { items: true } },
  items: { select: { quantity: true } },
}

// itemCount: order lines; units: total quantity across the lines.
const toRow = ({ _count, items, ...order }) => ({
  ...order,
  itemCount: _count.items,
  units: items.reduce((sum, item) => sum + item.quantity, 0),
})

// queue: pending | approved | rejected | fulfilled. Pending: oldest first, so the
// longest-waiting orders are handled first; the others: newest decision first.
export async function listNetworkOrders(user, { queue = 'pending', dealerId, search, limit, offset }) {
  const where = {
    ...networkWhere(user.manufacturerId),
    status: QUEUE_STATUS[queue],
    ...(dealerId && { dealerId }),
    ...(search && {
      OR: [{ id: { contains: search } }, { customer: { name: { contains: search } } }, { dealer: { name: { contains: search } } }],
    }),
  }
  const orderBy =
    queue === 'pending'
      ? [{ createdAt: 'asc' }]
      : queue === 'fulfilled'
        ? [{ updatedAt: 'desc' }]
        : queue === 'accepted'
          ? [{ dealerRespondedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }]
          : [{ reviewedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }]
  const [total, rows] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.findMany({ where, orderBy, take: limit, skip: offset, select: orderSelect }),
  ])
  return { total, items: rows.map(toRow) }
}

// -> { manufacturer, pending: { count, value, oldestDays }, approvedRecent, rejectedRecent,
//      counts: { pending, approved, accepted, closed, fulfilled },
//      network: { revenue: { value, orders }, pipeline: { value, orders }, dealers, activeDealers, claims,
//                 incentives: { earned, programs, dealersEarning } },
//      dealers: [{ id, name, pending }],
//      locations: [{ id, name, city, state, region, tier, status, latitude, longitude, pending }] }
export async function getApprovalSummary(user, now = new Date()) {
  const where = networkWhere(user.manufacturerId)
  const since = new Date(now.getTime() - RECENT_DAYS * DAY_MS)
  const [manufacturer, dealers, pending, oldest, groups, approvedRecent, rejectedRecent, byDealer, revenue, pipeline, claims, incentives] = await Promise.all([
    prisma.manufacturer.findUnique({ where: { id: user.manufacturerId }, select: { id: true, name: true } }),
    prisma.dealer.findMany({ where: { manufacturerId: user.manufacturerId }, orderBy: { name: 'asc' }, select: { id: true, name: true, status: true, city: true, state: true, region: true, tier: true, latitude: true, longitude: true } }),
    prisma.order.aggregate({ where: { ...where, status: 'submitted' }, _count: { _all: true }, _sum: { total: true } }),
    prisma.order.findFirst({ where: { ...where, status: 'submitted' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    prisma.order.groupBy({ by: ['status'], where, _count: { _all: true } }),
    prisma.order.count({ where: { ...where, status: { in: ['approved', 'fulfilled'] }, reviewedAt: { gte: since } } }),
    prisma.order.count({ where: { ...where, status: { in: ['rejected', 'declined'] }, updatedAt: { gte: since } } }),
    prisma.order.groupBy({ by: ['dealerId'], where: { ...where, status: 'submitted' }, _count: { _all: true } }),
    // Revenue: orders the dealers confirmed at the manufacturer's price (accepted or fulfilled).
    prisma.order.aggregate({ where: { ...where, status: { in: ['accepted', 'fulfilled'] } }, _count: { _all: true }, _sum: { total: true } }),
    // Pipeline: quoted orders, waiting for the dealer to accept.
    prisma.order.aggregate({ where: { ...where, status: 'approved' }, _count: { _all: true }, _sum: { total: true } }),
    prisma.claim.count({ where: { dealer: { manufacturerId: user.manufacturerId } } }),
    // Incentives: payout earned by the network's dealers across the programs.
    prisma.incentiveProgress.findMany({ where: { dealer: { manufacturerId: user.manufacturerId } }, select: { dealerId: true, programId: true, earned: true } }),
  ])
  const byStatus = Object.fromEntries(groups.map((g) => [g.status, g._count._all]))
  const pendingByDealer = Object.fromEntries(byDealer.map((g) => [g.dealerId, g._count._all]))

  return {
    manufacturer,
    pending: {
      count: pending._count._all,
      value: round2(pending._sum.total ?? 0),
      oldestDays: oldest ? Math.floor((now - oldest.createdAt) / DAY_MS) : null,
    },
    approvedRecent,
    rejectedRecent,
    recentDays: RECENT_DAYS,
    counts: {
      pending: byStatus.submitted ?? 0,
      approved: byStatus.approved ?? 0,
      accepted: (byStatus.accepted ?? 0) + (byStatus.fulfilled ?? 0),
      closed: (byStatus.rejected ?? 0) + (byStatus.declined ?? 0),
      fulfilled: byStatus.fulfilled ?? 0,
    },
    // Network figures for the tiles at the top of Order Approvals.
    network: {
      revenue: { value: round2(revenue._sum.total ?? 0), orders: revenue._count._all },
      pipeline: { value: round2(pipeline._sum.total ?? 0), orders: pipeline._count._all },
      dealers: dealers.length,
      activeDealers: dealers.filter((d) => d.status === 'active').length,
      claims,
      incentives: {
        earned: round2(incentives.reduce((sum, p) => sum + p.earned, 0)),
        programs: new Set(incentives.map((p) => p.programId)).size,
        dealersEarning: new Set(incentives.filter((p) => p.earned > 0).map((p) => p.dealerId)).size,
      },
    },
    dealers: dealers.map((d) => ({ id: d.id, name: d.name, pending: pendingByDealer[d.id] ?? 0 })),
    // Dealer map: dealers that have a location.
    locations: dealers
      .filter((d) => d.latitude != null && d.longitude != null)
      .map((d) => ({ ...d, pending: pendingByDealer[d.id] ?? 0 })),
  }
}

// Insights for the Order Details screen, from the network's orders.
//   quotes:   quoted orders waiting for the dealer to accept; `stale` = waiting
//             more than STALE_QUOTE_DAYS since the quote was sent
//   approval: decisions in the last 90 days: average days from order to quote
//             (quoted orders only), how many quoted, and the most common rejection reason
//   answers:  dealers' answers to quotes in the last 90 days (accepted / declined)
//   topDealer: dealer with the highest confirmed order value (accepted or
//             fulfilled, ordered in the last 90 days) and its share
export const STALE_QUOTE_DAYS = 7
const INSIGHT_DAYS = 90

export async function getOrderDeskInsights(user, now = new Date()) {
  const where = networkWhere(user.manufacturerId)
  const since = new Date(now.getTime() - INSIGHT_DAYS * DAY_MS)
  const staleBefore = new Date(now.getTime() - STALE_QUOTE_DAYS * DAY_MS)
  const [quotes, decisions, answers, byDealer, dealers] = await Promise.all([
    prisma.order.findMany({ where: { ...where, status: 'approved' }, orderBy: { reviewedAt: 'asc' }, select: { id: true, total: true, reviewedAt: true, dealer: { select: { name: true } } } }),
    prisma.order.findMany({ where: { ...where, reviewedAt: { gte: since } }, select: { status: true, createdAt: true, reviewedAt: true, rejectionReason: true } }),
    prisma.order.findMany({ where: { ...where, dealerRespondedAt: { gte: since } }, select: { status: true, declineReason: true } }),
    prisma.order.groupBy({ by: ['dealerId'], where: { ...where, status: { in: ['accepted', 'fulfilled'] }, createdAt: { gte: since } }, _sum: { total: true }, _count: { _all: true } }),
    prisma.dealer.findMany({ where: { manufacturerId: user.manufacturerId }, select: { id: true, name: true } }),
  ])

  const stale = quotes.filter((q) => q.reviewedAt && q.reviewedAt < staleBefore)
  const oldest = quotes[0]
  const sum = (rows) => round2(rows.reduce((s, r) => s + r.total, 0))

  const rejected = decisions.filter((d) => d.status === 'rejected')
  const reasons = new Map()
  for (const r of rejected) if (r.rejectionReason) reasons.set(r.rejectionReason, (reasons.get(r.rejectionReason) ?? 0) + 1)
  const topReason = [...reasons.entries()].sort((a, b) => b[1] - a[1])[0] ?? null
  // Average days from the dealer's order to the manufacturer's quote (quoted orders only).
  const quoted = decisions.filter((d) => d.status !== 'rejected')
  const avgDays = quoted.length
    ? Math.round((quoted.reduce((s, d) => s + (d.reviewedAt - d.createdAt), 0) / quoted.length / DAY_MS) * 10) / 10
    : null

  const declined = answers.filter((a) => a.status === 'declined').length

  const totalValue = byDealer.reduce((s, g) => s + (g._sum.total ?? 0), 0)
  const top = [...byDealer].sort((a, b) => (b._sum.total ?? 0) - (a._sum.total ?? 0))[0]
  const names = Object.fromEntries(dealers.map((d) => [d.id, d.name]))

  return {
    days: INSIGHT_DAYS,
    staleDays: STALE_QUOTE_DAYS,
    quotes: {
      count: quotes.length,
      value: sum(quotes),
      stale: { count: stale.length, value: sum(stale) },
      oldest: oldest?.reviewedAt
        ? { id: oldest.id, dealer: oldest.dealer.name, days: Math.floor((now - oldest.reviewedAt) / DAY_MS) }
        : null,
    },
    approval: {
      decided: decisions.length,
      approved: decisions.length - rejected.length,
      rejected: rejected.length,
      avgDays,
      topReason: topReason ? { reason: topReason[0], count: topReason[1] } : null,
    },
    answers: { total: answers.length, accepted: answers.length - declined, declined },
    topDealer: top
      ? {
          id: top.dealerId,
          name: names[top.dealerId] ?? top.dealerId,
          value: round2(top._sum.total ?? 0),
          orders: top._count._all,
          share: totalValue ? Math.round(((top._sum.total ?? 0) / totalValue) * 100) : 0,
        }
      : null,
  }
}

export async function getNetworkOrder(user, orderId) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, ...networkWhere(user.manufacturerId) },
    select: {
      ...orderSelect,
      reviewedBy: { select: { name: true } },
      createdBy: { select: { name: true } },
      dealerRespondedBy: { select: { name: true } },
      customer: { select: { name: true, type: true, city: true } },
      items: {
        select: { id: true, quantity: true, unitPrice: true, product: { select: { id: true, sku: true, name: true, imageUrl: true, category: true, unitPrice: true } } },
      },
    },
  })
  if (!order) return null
  const { _count, ...rest } = order
  return { ...rest, itemCount: _count.items, units: order.items.reduce((sum, item) => sum + item.quantity, 0) }
}

// Approve or reject a submitted order. Only orders still waiting can be
// decided, so two people can't decide the same order twice. Approving sends
// the dealer a quote. The order desk may change a line's quantity or price
// (edits: [{ id, quantity, unitPrice }]); other lines keep their quantity and
// get the current catalogue price.
async function decide(user, orderId, status, reason, edits = [], note = null, deliveryDate = null) {
  const order = await prisma.order.findFirst({ where: { id: orderId, ...networkWhere(user.manufacturerId) } })
  if (!order) throw notFound('Order not found.')
  if (order.status !== 'submitted') throw badRequest(`Order ${order.id} is ${order.status}; only submitted orders can be approved or rejected.`)
  if (new Set(edits.map((e) => e.id)).size !== edits.length) throw badRequest('Each order line can appear only once.')

  const now = new Date()
  const changes = []
  const count = await prisma.$transaction(async (tx) => {
    let total = order.total
    if (status === 'approved') {
      const lines = await tx.orderItem.findMany({
        where: { orderId: order.id },
        select: { id: true, quantity: true, product: { select: { sku: true, unitPrice: true } } },
      })
      const editOf = new Map(edits.map((e) => [e.id, e]))
      if (edits.some((e) => !lines.some((line) => line.id === e.id))) throw badRequest('One or more lines are not on this order.')
      total = 0
      for (const line of lines) {
        const edit = editOf.get(line.id)
        const quantity = edit?.quantity ?? line.quantity
        const unitPrice = edit?.unitPrice ?? line.product.unitPrice
        if (quantity !== line.quantity || unitPrice !== line.product.unitPrice) {
          changes.push({ sku: line.product.sku, quantity: [line.quantity, quantity], unitPrice: [line.product.unitPrice, unitPrice] })
        }
        await tx.orderItem.update({ where: { id: line.id }, data: { quantity, unitPrice } })
        total += quantity * unitPrice
      }
      total = Math.round(total * 100) / 100
    }
    const result = await tx.order.updateMany({
      where: { id: order.id, status: 'submitted' },
      data: { status, total, reviewedById: user.id, reviewedAt: now, rejectionReason: reason ?? null, quoteNote: status === 'approved' ? note : null, expectedDelivery: status === 'approved' ? deliveryDate : null, updatedAt: now },
    })
    if (result.count === 0) throw badRequest(`Order ${order.id} was already decided.`)
    return result.count
  })
  if (count === 0) throw badRequest(`Order ${order.id} was already decided.`)

  await logAudit({
    userId: user.id,
    action: 'order.status',
    entity: 'Order',
    entityId: order.id,
    details: { from: 'submitted', to: status, ...(reason && { reason }), ...(changes.length && { changes }), ...(note && { note }), ...(deliveryDate && { deliveryDate: deliveryDate.toISOString().slice(0, 10) }) },
  })
  return getNetworkOrder(user, order.id)
}

export const approveOrder = (user, orderId, edits, note, deliveryDate) =>
  decide(user, orderId, 'approved', undefined, edits, note, deliveryDate)
export const rejectOrder = (user, orderId, reason) => decide(user, orderId, 'rejected', reason)
