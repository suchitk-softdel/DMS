import express, { Router } from 'express'
import {
  ACCEPTANCE_METHODS,
  CLAIM_STAGES,
  MODULES,
  OPPORTUNITY_STAGES,
  ORDER_STATUSES,
  ORDER_TYPES,
} from '../constants/domain.js'
import { requireAuth, requireDealer, requireModule } from '../middlewares/auth.js'
import { getDealer, listCustomers, listProducts } from '../services/catalogService.js'
import {
  createClaim,
  getClaimsSummary,
  listClaims,
  listRegistrations,
  listUnregisteredUnits,
  registerWarranty,
  registrationCountsByProduct,
} from '../services/claimService.js'
import { MAX_PHOTO_BYTES, MAX_PHOTOS, readClaimPhoto, saveClaimPhoto, sendPhoto } from '../services/claimPhotoService.js'
import { getDealer360 } from '../services/dealer360Service.js'
import { getHomeSummary } from '../services/homeService.js'
import { listIncentives } from '../services/incentiveService.js'
import { getInventoryOverview, listInventory } from '../services/inventoryService.js'
import { listOpportunities } from '../services/opportunityService.js'
import { getPlaceOrders, placeOrder } from '../services/placeOrderService.js'
import {
  cancelProposal,
  createProposal,
  CUSTOMER_TYPES,
  decideProposal,
  getProposal,
  getProposalProducts,
  installProposal,
  listProposals,
  PROPOSAL_STATUSES,
  sendProposal,
  updateProposal,
} from '../services/proposalService.js'
import { getOrdersSummary } from '../services/orderInsightService.js'
import { createOrder, getOrder, listOrders, ORDER_SORT_FIELDS, ORDER_STAGES, updateOrderStatus } from '../services/orderService.js'
import { listSales, monthlySalesTotals } from '../services/salesService.js'
import { getTrainingOverview } from '../services/trainingService.js'
import { requiredArray, requiredEnum, requiredNumber, requiredString } from '../utils/body.js'
import { badRequest, forbidden, notFound } from '../utils/httpError.js'
import { intInRange, optionalEnum, optionalMonth } from '../utils/query.js'

// Every route here returns data for the signed-in user's own dealership only.
// The dealer comes from the session, never from the request, so one dealer
// can't read another dealer's data.
export const dealerDataRouter = Router()
dealerDataRouter.use(requireAuth, requireDealer)

// Dealer profile (FR-HOME-1, FR-D360-1) ---------------------------------------
dealerDataRouter.get('/dealers/:id', async (req, res) => {
  if (req.params.id !== req.user.dealerId) throw forbidden()
  const dealer = await getDealer(req.user.dealerId)
  if (!dealer) throw notFound('Dealer not found.')
  res.json(dealer)
})

// Home dashboard (SRS 3.1): KPIs, AI insight and recent activity in one call.
// The service leaves out anything from modules the user's role can't open.
dealerDataRouter.get('/home', requireModule(MODULES.HOME), async (req, res) => {
  res.json(await getHomeSummary(req.user))
})

// Product catalogue: needed by orders, inventory and warranty screens -----------
dealerDataRouter.get('/products', async (_req, res) => {
  res.json(await listProducts())
})

// Customers of this dealership (for new proposals). ?search=name
dealerDataRouter.get('/customers', requireModule(MODULES.ORDERS, MODULES.PLACE_ORDERS), async (req, res) => {
  res.json(
    await listCustomers(req.user.dealerId, {
      search: typeof req.query.search === 'string' ? req.query.search.trim() || undefined : undefined,
      limit: intInRange(req.query.limit, { min: 1, max: 500, fallback: 100, name: 'limit' }),
    }),
  )
})

// Orders & Quotes (SRS 3.4) ---------------------------------------------------
dealerDataRouter.get('/orders', requireModule(MODULES.ORDERS), async (req, res) => {
  res.json(
    await listOrders(req.user.dealerId, {
      type: optionalEnum(req.query.type, ORDER_TYPES, 'type'),
      status: optionalEnum(req.query.status, ORDER_STATUSES, 'status'),
      stage: optionalEnum(req.query.stage, ORDER_STAGES, 'stage'),
      search: typeof req.query.search === 'string' ? req.query.search.trim() || undefined : undefined,
      limit: intInRange(req.query.limit, { min: 1, max: 500, fallback: 100, name: 'limit' }),
      offset: intInRange(req.query.offset, { min: 0, max: 1_000_000, fallback: 0, name: 'offset' }),
      sort: optionalEnum(req.query.sort, ORDER_SORT_FIELDS, 'sort'),
      dir: optionalEnum(req.query.dir, ['asc', 'desc'], 'dir'),
    }),
  )
})

// Counts per status, orders awaiting approval (FR-ORD-6) and the Order Insight
// on quotes likely to close (FR-ORD-5). Before /orders/:id so "summary" is not
// read as an order number.
dealerDataRouter.get('/orders/summary', requireModule(MODULES.ORDERS), async (req, res) => {
  res.json(await getOrdersSummary(req.user))
})

dealerDataRouter.get('/orders/:id', requireModule(MODULES.ORDERS), async (req, res) => {
  const order = await getOrder(req.user.dealerId, req.params.id)
  if (!order) throw notFound('Order not found.')
  res.json(order)
})

// New order request. Body: { status?: draft|submitted, items: [{ productId, quantity }] }
// The app is dealer <-> manufacturer only: an order request has no end
// customer, and customer quotes are no longer created.
dealerDataRouter.post('/orders', requireModule(MODULES.ORDERS), async (req, res) => {
  const body = req.body ?? {}
  const order = await createOrder(req.user, {
    type: 'order',
    status: body.status === undefined ? 'draft' : requiredEnum(body.status, ['draft', 'submitted'], 'status'),
    items: requiredArray(body.items, 'items').map((item, i) => ({
      productId: requiredString(item?.productId, `items[${i}].productId`, { maxLength: 40 }),
      quantity: requiredNumber(item?.quantity, `items[${i}].quantity`, { min: 1, max: 500, integer: true }),
    })),
  })
  res.status(201).json(order)
})

// Move an order/quote to its next status. Body: { status, acceptance?, reason? }
// Marking a quote accepted needs acceptance: { method: email|phone|signedCopy|inPerson,
// contact (who accepted), note? }.
dealerDataRouter.patch('/orders/:id/status', requireModule(MODULES.ORDERS), async (req, res) => {
  const raw = req.body?.acceptance
  const acceptance =
    raw && typeof raw === 'object'
      ? {
          method: requiredEnum(raw.method, ACCEPTANCE_METHODS, 'acceptance.method'),
          contact: requiredString(raw.contact, 'acceptance.contact', { maxLength: 120 }),
          note: typeof raw.note === 'string' && raw.note.trim() ? requiredString(raw.note, 'acceptance.note', { maxLength: 300 }) : null,
        }
      : null
  // Declining the manufacturer's quote on an order needs { reason }.
  const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? requiredString(req.body.reason, 'reason', { maxLength: 300 }) : null
  res.json(await updateOrderStatus(req.user, req.params.id, requiredEnum(req.body?.status, ORDER_STATUSES, 'status'), acceptance, reason))
})

// Dealer 360 (SRS 3.3): tiles, revenue trend, Health Score breakdown,
// recommendations and timeline in one call.
dealerDataRouter.get('/dealer360', requireModule(MODULES.DEALER_360), async (req, res) => {
  res.json(await getDealer360(req.user))
})

// Sales (Dealer 360 revenue and trends, SRS 3.3) --------------------------------
const salesRange = (query) => ({
  from: optionalMonth(query.from, 'from'),
  to: optionalMonth(query.to, 'to'),
})

dealerDataRouter.get('/sales', requireModule(MODULES.DEALER_360), async (req, res) => {
  res.json(await listSales(req.user.dealerId, salesRange(req.query)))
})

dealerDataRouter.get('/sales/monthly', requireModule(MODULES.DEALER_360), async (req, res) => {
  res.json(await monthlySalesTotals(req.user.dealerId, salesRange(req.query)))
})

// Inventory (SRS 3.5) ---------------------------------------------------------
dealerDataRouter.get('/inventory', requireModule(MODULES.INVENTORY), async (req, res) => {
  res.json(await listInventory(req.user.dealerId))
})

// Inventory dashboard: pricing summary, products with their last 3 months of
// sales, orders with the manufacturer and product insights.
dealerDataRouter.get('/inventory/overview', requireModule(MODULES.INVENTORY), async (req, res) => {
  res.json(await getInventoryOverview(req.user.dealerId))
})

// Place Orders: the dealer sells its stock to customers ------------------------
// Products with available quantity and base price, and the latest sales.
dealerDataRouter.get('/place-orders', requireModule(MODULES.PLACE_ORDERS), async (req, res) => {
  res.json(await getPlaceOrders(req.user.dealerId))
})

// Sell one product. Body: { productId, quantity, sellingPrice }. The service
// checks stock and that the selling price is above the base price.
dealerDataRouter.post('/place-orders', requireModule(MODULES.PLACE_ORDERS), async (req, res) => {
  const body = req.body ?? {}
  const sale = await placeOrder(req.user, {
    productId: requiredString(body.productId, 'productId', { maxLength: 40 }),
    quantity: requiredNumber(body.quantity, 'quantity', { min: 1, max: 500, integer: true }),
    sellingPrice: Math.round(requiredNumber(body.sellingPrice, 'sellingPrice', { min: 0.01, max: 1000000 }) * 100) / 100,
  })
  res.status(201).json(sale)
})

// Customer proposals: the dealer offers its customer products and prices ------
// Same permission as Place Orders (selling to customers).
const optionalText = (value, name, maxLength) =>
  typeof value === 'string' && value.trim() ? requiredString(value, name, { maxLength }) : null

const proposalItems = (items) =>
  requiredArray(items, 'items', { maxLength: 30 }).map((item, i) => ({
    productId: requiredString(item?.productId, `items[${i}].productId`, { maxLength: 40 }),
    quantity: requiredNumber(item?.quantity, `items[${i}].quantity`, { min: 1, max: 500, integer: true }),
    unitPrice: requiredNumber(item?.unitPrice, `items[${i}].unitPrice`, { min: 0.01, max: 1000000 }),
  }))

// 'YYYY-MM-DD' -> that day at 00:00 UTC.
function requiredDay(value, name) {
  const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw badRequest(`${name} must be a date (YYYY-MM-DD).`)
  return date
}

// -> { proposals, counts, value, promisedUnits, validDays }. ?status= (or closed), ?search=
dealerDataRouter.get('/proposals', requireModule(MODULES.PLACE_ORDERS), async (req, res) => {
  res.json(
    await listProposals(req.user.dealerId, {
      status: optionalEnum(req.query.status, [...PROPOSAL_STATUSES, 'closed'], 'status'),
      search: typeof req.query.search === 'string' ? req.query.search.trim() || undefined : undefined,
    }),
  )
})

// Products to offer, with stock, units promised on accepted proposals and free units.
// Before /proposals/:id so "products" is not read as a proposal number.
dealerDataRouter.get('/proposals/products', requireModule(MODULES.PLACE_ORDERS), async (req, res) => {
  res.json(await getProposalProducts(req.user.dealerId))
})

dealerDataRouter.get('/proposals/:id', requireModule(MODULES.PLACE_ORDERS), async (req, res) => {
  const proposal = await getProposal(req.user.dealerId, req.params.id)
  if (!proposal) throw notFound('Proposal not found.')
  res.json(proposal)
})

// New draft. Body: { customer: { id } | { name, type, city, phone? }, requirement, items: [{ productId, quantity, unitPrice }] }
dealerDataRouter.post('/proposals', requireModule(MODULES.PLACE_ORDERS), async (req, res) => {
  const body = req.body ?? {}
  const raw = body.customer && typeof body.customer === 'object' ? body.customer : {}
  const customer =
    typeof raw.id === 'string' && raw.id.trim()
      ? { id: raw.id.trim(), phone: optionalText(raw.phone, 'customer.phone', 30) }
      : {
          name: requiredString(raw.name, 'customer.name', { maxLength: 120 }),
          type: requiredEnum(raw.type, CUSTOMER_TYPES, 'customer.type'),
          city: requiredString(raw.city, 'customer.city', { maxLength: 80 }),
          phone: optionalText(raw.phone, 'customer.phone', 30),
        }
  const proposal = await createProposal(req.user, {
    customer,
    requirement: requiredString(body.requirement, 'requirement', { maxLength: 1000 }),
    items: proposalItems(body.items),
  })
  res.status(201).json(proposal)
})

// Change a draft. Body: { requirement, items }
dealerDataRouter.put('/proposals/:id', requireModule(MODULES.PLACE_ORDERS), async (req, res) => {
  const body = req.body ?? {}
  res.json(
    await updateProposal(req.user, req.params.id, {
      requirement: requiredString(body.requirement, 'requirement', { maxLength: 1000 }),
      items: proposalItems(body.items),
    }),
  )
})

// Draft -> sent (shared with the customer).
dealerDataRouter.post('/proposals/:id/send', requireModule(MODULES.PLACE_ORDERS), async (req, res) => {
  res.json(await sendProposal(req.user, req.params.id))
})

// The customer's answer. Body: { decision: accepted|rejected|changes, note? }
// rejected needs the reason, changes needs what to change.
dealerDataRouter.post('/proposals/:id/decision', requireModule(MODULES.PLACE_ORDERS), async (req, res) => {
  const body = req.body ?? {}
  const decision = requiredEnum(body.decision, ['accepted', 'rejected', 'changes'], 'decision')
  res.json(await decideProposal(req.user, req.params.id, decision, optionalText(body.note, 'note', 500)))
})

// Body: { reason }
dealerDataRouter.post('/proposals/:id/cancel', requireModule(MODULES.PLACE_ORDERS), async (req, res) => {
  res.json(await cancelProposal(req.user, req.params.id, requiredString(req.body?.reason, 'reason', { maxLength: 300 })))
})

// Accepted -> installed: stock goes down, the sale is recorded and the
// warranty of each equipment unit is registered.
// Body: { installDate: 'YYYY-MM-DD', serials: [{ itemId, serialNumbers: ['SN...'] }] }
dealerDataRouter.post('/proposals/:id/install', requireModule(MODULES.PLACE_ORDERS), async (req, res) => {
  const body = req.body ?? {}
  const serials = Array.isArray(body.serials) ? body.serials : []
  if (serials.length > 30) throw badRequest('serials must have at most 30 entries.')
  res.json(
    await installProposal(req.user, req.params.id, {
      installDate: requiredDay(body.installDate, 'installDate'),
      serials: serials.map((entry, i) => ({
        itemId: requiredNumber(entry?.itemId, `serials[${i}].itemId`, { min: 1, max: Number.MAX_SAFE_INTEGER, integer: true }),
        serialNumbers: requiredArray(entry?.serialNumbers, `serials[${i}].serialNumbers`, { minLength: 0, maxLength: 500 }).map((s, j) =>
          requiredString(s, `serials[${i}].serialNumbers[${j}]`, { maxLength: 40 }),
        ),
      })),
    }),
  )
})

// Warranty & Claims (SRS 3.7) -------------------------------------------------
// Board tiles: open claims, average resolution time, approval rate (FR-WAR-4).
dealerDataRouter.get('/claims/summary', requireModule(MODULES.WARRANTY), async (req, res) => {
  res.json(await getClaimsSummary(req.user.dealerId))
})

dealerDataRouter.get('/claims', requireModule(MODULES.WARRANTY), async (req, res) => {
  res.json(
    await listClaims(req.user.dealerId, { stage: optionalEnum(req.query.stage, CLAIM_STAGES, 'stage') }),
  )
})

// File a claim against a registered unit.
// Body: { registrationId, amount, description, photoIds } (1 to 5 photos uploaded first)
dealerDataRouter.post('/claims', requireModule(MODULES.WARRANTY), async (req, res) => {
  const body = req.body ?? {}
  const photoIds = requiredArray(body.photoIds, 'photoIds', { minLength: 1, maxLength: MAX_PHOTOS })
  const claim = await createClaim(req.user, {
    registrationId: requiredString(body.registrationId, 'registrationId', { maxLength: 40 }),
    amount: requiredNumber(body.amount, 'amount', { min: 1, max: 100000 }),
    description: requiredString(body.description, 'description', { maxLength: 500 }),
    photoIds: photoIds.map((id) => requiredString(id, 'photoIds', { maxLength: 40 })),
  })
  res.status(201).json(claim)
})

// Upload one photo as proof for a claim: the raw image as the body
// (Content-Type image/jpeg or image/png, at most 5 MB). -> { id, mimeType, size }
dealerDataRouter.post(
  '/claim-photos',
  requireModule(MODULES.WARRANTY),
  express.raw({ type: ['image/jpeg', 'image/png'], limit: MAX_PHOTO_BYTES }),
  async (req, res) => {
    res.status(201).json(await saveClaimPhoto(req.user, req.body))
  },
)

// A claim photo of this dealership.
dealerDataRouter.get('/claim-photos/:id', requireModule(MODULES.WARRANTY), async (req, res) => {
  const photo = await readClaimPhoto(req.user, req.params.id)
  if (!photo) throw notFound('Photo not found.')
  sendPhoto(res, photo)
})

// Equipment units of fulfilled orders that are not registered yet (Register Warranty).
dealerDataRouter.get('/registrations/pending', requireModule(MODULES.WARRANTY), async (req, res) => {
  res.json(await listUnregisteredUnits(req.user.dealerId))
})

// Per product: registered units and how many can take a claim now (Submit Claim list).
// -> [{ productId, registered, claimable }]
dealerDataRouter.get('/registrations/by-product', requireModule(MODULES.WARRANTY), async (req, res) => {
  res.json(await registrationCountsByProduct(req.user.dealerId))
})

// Register one installed unit. Body: { orderItemId, serialNumber }
// The dealer types the serial number from the unit's nameplate (unique). The
// install date is today; the warranty runs from it (each product's warrantyYears).
dealerDataRouter.post('/registrations', requireModule(MODULES.WARRANTY), async (req, res) => {
  const body = req.body ?? {}
  const registration = await registerWarranty(req.user, {
    orderItemId: requiredNumber(body.orderItemId, 'orderItemId', { min: 1, max: Number.MAX_SAFE_INTEGER, integer: true }),
    serialNumber: requiredString(body.serialNumber, 'serialNumber', { maxLength: 40 }),
  })
  res.status(201).json(registration)
})

// Registered units (to pick the unit a claim is for), with warranty end date,
// expired flag and any open claim. ?productId= (one product), ?search=serial, SKU or order number
dealerDataRouter.get('/registrations', requireModule(MODULES.WARRANTY), async (req, res) => {
  res.json(
    await listRegistrations(req.user.dealerId, {
      search: typeof req.query.search === 'string' ? req.query.search.trim() || undefined : undefined,
      productId: typeof req.query.productId === 'string' ? req.query.productId.trim() || undefined : undefined,
      limit: intInRange(req.query.limit, { min: 1, max: 200, fallback: 50, name: 'limit' }),
    }),
  )
})

// Incentives & Training (SRS 3.6) ---------------------------------------------
dealerDataRouter.get('/incentives', requireModule(MODULES.INCENTIVES), async (req, res) => {
  res.json(await listIncentives(req.user.dealerId))
})

dealerDataRouter.get('/training', requireModule(MODULES.INCENTIVES), async (req, res) => {
  res.json(await getTrainingOverview(req.user.id))
})

// Sales Coach (SRS 3.8) -------------------------------------------------------
dealerDataRouter.get('/opportunities', requireModule(MODULES.SALES_COACH), async (req, res) => {
  res.json(
    await listOpportunities(req.user.dealerId, {
      stage: optionalEnum(req.query.stage, OPPORTUNITY_STAGES, 'stage'),
    }),
  )
})

