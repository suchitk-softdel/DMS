import { Router } from 'express'
import { MODULES } from '../constants/domain.js'
import { requireAuth, requireManufacturer, requireModule } from '../middlewares/auth.js'
import {
  APPROVAL_QUEUES,
  approveOrder,
  getApprovalSummary,
  getNetworkOrder,
  getOrderDeskInsights,
  listNetworkOrders,
  rejectOrder,
} from '../services/manufacturerService.js'
import { getClaimInsights, setInvestigation } from '../services/claimInsightService.js'
import { getClaimDeskSummary, getNetworkClaim, listNetworkClaims, moveClaim } from '../services/claimDeskService.js'
import { readClaimPhoto, sendPhoto } from '../services/claimPhotoService.js'
import { CLAIM_STAGES } from '../constants/domain.js'
import { requiredArray, requiredEnum, requiredNumber, requiredString } from '../utils/body.js'
import { badRequest, notFound } from '../utils/httpError.js'
import { intInRange, optionalEnum } from '../utils/query.js'

// Manufacturer order desk: approve or reject the orders that dealers send, and
// see dealer claim insights (unusual claim patterns, investigation flag).
// Only manufacturer users with the Order Approvals module; each sees its own
// dealer network only.
export const manufacturerRouter = Router()
manufacturerRouter.use(requireAuth, requireManufacturer, requireModule(MODULES.ORDER_APPROVALS))

// Counts, waiting value, oldest waiting order and pending orders per dealer.
manufacturerRouter.get('/orders/summary', async (req, res) => {
  res.json(await getApprovalSummary(req.user))
})

// Order Details insights: quotes waiting on dealers, approval speed and rate,
// dealers' answers to quotes and the top dealer (last 90 days).
manufacturerRouter.get('/orders/insights', async (req, res) => {
  res.json(await getOrderDeskInsights(req.user))
})

// ?queue=pending|approved|accepted|closed|fulfilled &dealerId &search &limit &offset
manufacturerRouter.get('/orders', async (req, res) => {
  res.json(
    await listNetworkOrders(req.user, {
      queue: optionalEnum(req.query.queue, APPROVAL_QUEUES, 'queue') ?? 'pending',
      dealerId: typeof req.query.dealerId === 'string' && req.query.dealerId ? req.query.dealerId : undefined,
      search: typeof req.query.search === 'string' ? req.query.search.trim() || undefined : undefined,
      limit: intInRange(req.query.limit, { min: 1, max: 200, fallback: 25, name: 'limit' }),
      offset: intInRange(req.query.offset, { min: 0, max: 1_000_000, fallback: 0, name: 'offset' }),
    }),
  )
})

manufacturerRouter.get('/orders/:id', async (req, res) => {
  const order = await getNetworkOrder(req.user, req.params.id)
  if (!order) throw notFound('Order not found.')
  res.json(order)
})

// Approve and send the dealer a quote. Body (optional):
//   lines: [{ id, quantity, unitPrice }] to change a line's quantity or price;
//          lines left out keep their quantity and get the catalogue price.
//   note:  a message for the dealer (e.g. low stock), up to 500 characters.
//   deliveryDate: 'YYYY-MM-DD', the promised delivery date (today to 1 year ahead).
manufacturerRouter.post('/orders/:id/approve', async (req, res) => {
  const deliveryDate = parseDeliveryDate(req.body?.deliveryDate)
  const rawNote = req.body?.note
  if (rawNote != null && typeof rawNote !== 'string') throw badRequest('note must be text.')
  const note = rawNote?.trim() ? requiredString(rawNote, 'note', { maxLength: 500 }) : null
  const raw = req.body?.lines
  const lines =
    raw === undefined
      ? []
      : requiredArray(raw, 'lines', { minLength: 1, maxLength: 100 }).map((line, i) => ({
          id: requiredNumber(line?.id, `lines[${i}].id`, { min: 1, max: Number.MAX_SAFE_INTEGER, integer: true }),
          quantity: requiredNumber(line?.quantity, `lines[${i}].quantity`, { min: 1, max: 500, integer: true }),
          unitPrice: Math.round(requiredNumber(line?.unitPrice, `lines[${i}].unitPrice`, { min: 0.01, max: 1000000 }) * 100) / 100,
        }))
  res.json(await approveOrder(req.user, req.params.id, lines, note, deliveryDate))
})

// 'YYYY-MM-DD' -> Date at noon UTC (so it shows as the same day everywhere),
// from today up to a year ahead. Missing -> null.
function parseDeliveryDate(value) {
  if (value == null || value === '') return null
  const match = typeof value === 'string' && value.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  const date = match && new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12))
  if (!date || date.toISOString().slice(0, 10) !== value) throw badRequest('deliveryDate must be a date (YYYY-MM-DD).')
  const today = new Date()
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())
  // A day of slack each way for time zones.
  if (date.getTime() < todayUtc - 86400000 || date.getTime() > todayUtc + 367 * 86400000) {
    throw badRequest('deliveryDate must be from today up to one year ahead.')
  }
  return date
}

// Body: { reason } (required, shown to the dealer)
manufacturerRouter.post('/orders/:id/reject', async (req, res) => {
  const reason = requiredString(req.body?.reason, 'reason', { maxLength: 300 })
  res.json(await rejectOrder(req.user, req.params.id, reason))
})

// Warranty Management: the network's claims and the decisions on them.
manufacturerRouter.get('/claims/summary', async (req, res) => {
  res.json(await getClaimDeskSummary(req.user))
})

// ?stage=submitted|underReview|approved|reimbursed|rejected &dealerId &search &limit &offset
manufacturerRouter.get('/claims', async (req, res) => {
  res.json(
    await listNetworkClaims(req.user, {
      stage: optionalEnum(req.query.stage, CLAIM_STAGES, 'stage'),
      dealerId: typeof req.query.dealerId === 'string' && req.query.dealerId ? req.query.dealerId : undefined,
      search: typeof req.query.search === 'string' ? req.query.search.trim() || undefined : undefined,
      limit: intInRange(req.query.limit, { min: 1, max: 200, fallback: 25, name: 'limit' }),
      offset: intInRange(req.query.offset, { min: 0, max: 1_000_000, fallback: 0, name: 'offset' }),
    }),
  )
})

manufacturerRouter.get('/claims/:id', async (req, res) => {
  const claim = await getNetworkClaim(req.user, req.params.id)
  if (!claim) throw notFound('Claim not found.')
  res.json(claim)
})

// A claim photo (proof) of one of this manufacturer's dealers.
manufacturerRouter.get('/claim-photos/:id', async (req, res) => {
  const photo = await readClaimPhoto(req.user, req.params.id)
  if (!photo) throw notFound('Photo not found.')
  sendPhoto(res, photo)
})

// Move a claim one step forward. Body: { to, reason? } (reason required to reject)
manufacturerRouter.post('/claims/:id/stage', async (req, res) => {
  const body = req.body ?? {}
  const to = requiredEnum(body.to, CLAIM_STAGES, 'to')
  const reason = to === 'rejected' ? requiredString(body.reason, 'reason', { maxLength: 300 }) : null
  res.json(await moveClaim(req.user, req.params.id, { to, reason }))
})

// Dealer claim insights (shown on Order Approvals): dealers whose warranty
// claims look unusual compared with the network, with the reasons.
manufacturerRouter.get('/claim-insights', async (req, res) => {
  res.json(await getClaimInsights(req.user.manufacturerId))
})

// Open or close an investigation of a dealer. Body: { open: boolean, note?: string }
manufacturerRouter.post('/claim-insights/dealers/:id/investigation', async (req, res) => {
  const { open, note } = req.body ?? {}
  if (typeof open !== 'boolean') throw badRequest('open must be true or false.')
  if (note !== undefined && note !== null && typeof note !== 'string') throw badRequest('note must be text.')
  await setInvestigation(req.user, req.params.id, { open, note: note?.trim() || null })
  res.json(await getClaimInsights(req.user.manufacturerId))
})
