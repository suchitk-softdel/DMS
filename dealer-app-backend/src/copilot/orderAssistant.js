// "Create an order" in the Copilot: a guided, human-in-the-loop conversation
// that builds an order request to the manufacturer one question at a time
// (which product, how many, anything else) and creates it only after the
// dealer explicitly confirms the summary. Nothing is written before that.
//
// The draft travels in the answer's context ({ orderDraft }) like any other
// follow-up, so the server keeps no state. It comes back from the browser, so
// every turn re-checks it against the catalogue before using it.

import { MODULES } from '../constants/domain.js'
import { prisma } from '../db/prisma.js'
import { forecastDemand } from '../services/forecastService.js'
import { createOrder } from '../services/orderService.js'
import { CATEGORY_LABELS } from './vocabulary.js'

const MAX_QTY = 500 // same limit as POST /api/orders
const MAX_ITEMS = 20
const MAX_CHOICES = 8

const STEPS = ['product', 'pick', 'quantity', 'more', 'confirm']
const ORDERS_ACTION = { label: 'View Orders', module: MODULES.ORDERS }
const money = (v) => `$${(Math.round(v * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// --- Recognising the request -------------------------------------------------

const CREATE_VERB = /\b(create|place|make|start|raise|new|submit|put in|i want to|i'd like to|can you|please)\b/
const ORDER_NOUN = /\b(order|orders|purchase order|po)\b/
const DATA_QUESTION = /\b(how many|how much|count|number of|total|value|list|show|pending|open orders|status|last|this year|compare)\b/
// Questions ("what do I need to order?") go to the normal Copilot (forecast).
const QUESTION_START = /^\s*(what|which|when|why|who|how|should|do|does|is|are)\b/

// "create an order", "place a new order for 5 AC-C14-36", "reorder HP-C15-24"
export function isCreateOrderRequest(question) {
  const q = question.toLowerCase()
  if (QUESTION_START.test(q) && !/^\s*can you\b/.test(q)) return false
  if (/^\s*(re-?order|order)\b/.test(q) && !DATA_QUESTION.test(q)) return true
  return CREATE_VERB.test(q) && ORDER_NOUN.test(q) && !DATA_QUESTION.test(q)
}

// --- Reading the dealer's replies -------------------------------------------

const CANCEL = /^\s*(cancel|stop|abort|quit|exit|never ?mind|forget it)\b/i
const YES_MORE = /^\s*(yes|yeah|yep|add|another|more|add (another|more)( product)?)\b/i
const DONE = /^\s*(no|nope|done|that'?s (it|all)|finish|review|nothing else|no more)\b/i
const SUBMIT = /\b(submit|send|confirm|place it|yes,? submit|go ahead)\b/i
const SAVE_DRAFT = /\b(draft|save( it)?( for later)?)\b/i
const REMOVE = /^\s*(remove|delete|drop)\b/i

const WORD_NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, fifty: 50, hundred: 100 }

// Any number in a reply to "How many?" ("5", "5 units", "five").
function readQuantity(text) {
  const digits = text.match(/\b(\d{1,4})\b/)
  if (digits) return Number(digits[1])
  const word = text.toLowerCase().match(/\b([a-z]+)\b/g)?.find((w) => WORD_NUMBERS[w])
  return word ? WORD_NUMBERS[word] : null
}

// A quantity stated alongside a product ("10 units of ...", "x 4", "qty 3").
// Bare numbers are not read here: product names contain them ("3 Ton").
function explicitQuantity(text) {
  const m =
    text.match(/\b(\d{1,4})\s*(?:x|units?|pcs|pieces|nos?|qty)\b/i) ??
    text.match(/\b(?:x|qty|quantity)\s*:?\s*(\d{1,4})\b/i) ??
    text.match(/\b(?:order|reorder|add|need|want)\s+(\d{1,4})\s+(?:of\s+)?/i)
  return m ? Number(m[1]) : null
}

// --- Product search -----------------------------------------------------------

const STOP_WORDS = new Set(
  'a an the of for to me my i we please can you create place make start raise open new submit draft put in want need like would id order orders reorder purchase po units unit pcs pieces qty quantity x add another more some and with product products'.split(' '),
)
const CATEGORY_WORDS = { ac: 'airConditioner', aircon: 'airConditioner', conditioner: 'airConditioner', furnace: 'furnace', furnaces: 'furnace', heatpump: 'heatPump', handler: 'airHandler', thermostat: 'thermostat', thermostats: 'thermostat', iaq: 'indoorAirQuality', part: 'parts', parts: 'parts' }
const words = (text) => text.toLowerCase().replace(/[^a-z0-9.\- ]/g, ' ').split(/[\s-]+/).filter(Boolean)

function haystack(product) {
  return new Set([...words(product.sku), ...words(product.name), ...words(CATEGORY_LABELS[product.category] ?? ''), product.category.toLowerCase()])
}

// -> [products] best matches for free text ("AC-C14-36", "3 ton heat pump").
export function findProducts(catalogue, text) {
  const compact = text.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const bySku = catalogue.filter((p) => compact.includes(p.sku.replace(/[^A-Z0-9]/g, '')))
  if (bySku.length) return bySku.sort((a, b) => b.sku.length - a.sku.length).slice(0, 1)

  const terms = words(text).filter((w) => !STOP_WORDS.has(w))
  if (!terms.length) return []
  const scored = catalogue.map((product) => {
    const hay = haystack(product)
    const hits = terms.filter((t) => hay.has(t) || hay.has(t.replace(/s$/, '')) || CATEGORY_WORDS[t] === product.category).length
    return { product, hits }
  })
  // Every word should match; numbers alone ("3") are not enough to pick a product.
  const all = scored.filter((s) => s.hits === terms.length && terms.some((t) => !/^\d/.test(t)))
  if (all.length) return all.map((s) => s.product)
  const best = Math.max(...scored.map((s) => s.hits))
  return best > 0 && terms.length > 1 ? scored.filter((s) => s.hits === best && best >= terms.length - 1).map((s) => s.product) : []
}

// --- Draft handling -----------------------------------------------------------

// The draft from the browser, kept only if every part is still valid.
export function reviveDraft(raw, catalogueById) {
  const draft = raw?.orderDraft
  if (!draft || typeof draft !== 'object' || !STEPS.includes(draft.step)) return null
  const items = (Array.isArray(draft.items) ? draft.items : [])
    .filter((i) => catalogueById.has(i?.productId) && Number.isInteger(i?.quantity) && i.quantity >= 1 && i.quantity <= MAX_QTY)
    .slice(0, MAX_ITEMS)
  const pending = catalogueById.has(draft.pending) ? draft.pending : null
  const choices = (Array.isArray(draft.choices) ? draft.choices : []).filter((id) => catalogueById.has(id)).slice(0, MAX_CHOICES)
  let step = draft.step
  if (step === 'quantity' && !pending) step = 'product'
  if (step === 'pick' && !choices.length) step = 'product'
  if ((step === 'more' || step === 'confirm') && !items.length) step = 'product'
  return { step, items, pending, choices }
}

function addItem(draft, productId, quantity) {
  const items = draft.items.map((i) => ({ ...i }))
  const existing = items.find((i) => i.productId === productId)
  if (existing) existing.quantity = Math.min(MAX_QTY, existing.quantity + quantity)
  else items.push({ productId, quantity })
  return { ...draft, items, pending: null, choices: [] }
}

const context = (draft) => ({ orderDraft: draft })

function summaryTable(draft, catalogueById) {
  const rows = draft.items.map((i) => {
    const p = catalogueById.get(i.productId)
    return [p.sku, p.name, i.quantity, money(p.unitPrice), money(p.unitPrice * i.quantity)]
  })
  const total = draft.items.reduce((sum, i) => sum + i.quantity * catalogueById.get(i.productId).unitPrice, 0)
  return { table: { columns: ['SKU', 'Product', 'Qty', 'List price', 'Line total'], rows }, total }
}

// --- The questions ----------------------------------------------------------

async function askProduct(state, intro = '') {
  const lowStock = state.lowStock.slice(0, 3)
  const hint = lowStock.length
    ? ` Running low based on your 30-day forecast: ${lowStock.map((r) => `${r.sku} (short by ${r.shortfall})`).join(', ')}.`
    : ''
  return {
    text: `${intro}Which product would you like to order? Give me a SKU (for example AC-C14-36) or describe it (for example "3 ton heat pump").${hint}`,
    suggestions: lowStock.length ? lowStock.map((r) => r.sku) : ['3 ton air conditioner', 'Heat pump', 'Thermostat'],
    evidence: lowStock.length ? ['Demand forecast vs stock on hand + on order'] : [],
    context: context({ ...state.draft, step: 'product', pending: null, choices: [] }),
  }
}

function askPick(state, matches, text) {
  const choices = matches.slice(0, MAX_CHOICES)
  return {
    text: `I found ${plural(matches.length, 'product')} matching "${text.trim()}". Which one? Reply with the number or the SKU.${matches.length > MAX_CHOICES ? ` Showing the first ${MAX_CHOICES}; add more detail to narrow it down.` : ''}`,
    table: { columns: ['#', 'SKU', 'Product', 'List price'], rows: choices.map((p, i) => [i + 1, p.sku, p.name, money(p.unitPrice)]) },
    suggestions: choices.slice(0, 3).map((p) => p.sku),
    evidence: ['Product catalogue'],
    context: context({ ...state.draft, step: 'pick', pending: null, choices: choices.map((p) => p.id) }),
  }
}

function askQuantity(state, product, note = '') {
  const stock = state.stockById.get(product.id)
  const forecast = state.lowStock.find((r) => r.productId === product.id)
  const stockText = stock ? ` You have ${stock.onHand} on hand and ${stock.onOrder} already on order.` : ' You have none in stock.'
  const suggested = forecast?.shortfall > 0 ? forecast.shortfall : null
  return {
    text: `${note}${product.sku}, ${product.name} at ${money(product.unitPrice)} each.${stockText}${suggested ? ` The forecast suggests about ${suggested} more.` : ''} How many would you like to order?`,
    suggestions: [...new Set([suggested, 1, 5, 10].filter(Boolean))].slice(0, 3).map(String),
    evidence: stock ? ['Your stock levels'] : [],
    context: context({ ...state.draft, step: 'quantity', pending: product.id, choices: [] }),
  }
}

function askMore(state, draft, note) {
  const { table, total } = summaryTable(draft, state.catalogueById)
  return {
    text: `${note} Order so far: ${plural(draft.items.length, 'product')}, ${money(total)} at list price. Would you like to add another product?`,
    table,
    suggestions: ['Add another product', "No, that's all", 'Cancel'],
    context: context({ ...draft, step: 'more' }),
  }
}

function askConfirm(state, draft, note = '') {
  const { table, total } = summaryTable(draft, state.catalogueById)
  const units = draft.items.reduce((sum, i) => sum + i.quantity, 0)
  return {
    text: `${note}Please review your order request: ${plural(draft.items.length, 'product')}, ${plural(units, 'unit')}, ${money(total)} at list price. Submit it to the manufacturer for approval, save it as a draft, or cancel? Nothing is created until you choose.`,
    table,
    suggestions: ['Submit order', 'Save as draft', 'Cancel'],
    evidence: ['List prices from the product catalogue'],
    context: context({ ...draft, step: 'confirm' }),
  }
}

// --- One turn of the conversation ---------------------------------------------

async function loadState(user, now) {
  const [catalogue, stock, forecast] = await Promise.all([
    prisma.product.findMany({ orderBy: { sku: 'asc' }, select: { id: true, sku: true, name: true, category: true, unitPrice: true } }),
    prisma.inventory.findMany({ where: { dealerId: user.dealerId }, select: { productId: true, onHand: true, onOrder: true } }),
    forecastDemand(user.dealerId, now).catch(() => ({ items: [] })),
  ])
  return {
    catalogue,
    catalogueById: new Map(catalogue.map((p) => [p.id, p])),
    stockById: new Map(stock.map((s) => [s.productId, s])),
    lowStock: forecast.items
      .filter((r) => r.shortfall > 0)
      .sort((a, b) => b.shortfall - a.shortfall)
      .map((r) => ({ productId: r.product.id, sku: r.product.sku, shortfall: r.shortfall })),
  }
}

const EMPTY = { step: 'product', items: [], pending: null, choices: [] }

// Takes a product reply (and maybe a quantity in it) and moves on.
async function onProductText(state, draft, text) {
  const matches = findProducts(state.catalogue, text)
  if (!matches.length) {
    return askProduct({ ...state, draft }, `I couldn't find a product matching "${text.trim()}". `)
  }
  if (matches.length > 1) return askPick({ ...state, draft }, matches, text)
  const [product] = matches
  const quantity = explicitQuantity(text)
  if (quantity) return onQuantity(state, { ...draft, pending: product.id }, product, quantity)
  return askQuantity({ ...state, draft }, product)
}

function onQuantity(state, draft, product, quantity) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QTY) {
    return askQuantity({ ...state, draft }, product, `Please give a whole number between 1 and ${MAX_QTY}. `)
  }
  if (draft.items.length >= MAX_ITEMS && !draft.items.some((i) => i.productId === product.id)) {
    return askConfirm(state, draft, `An order can have at most ${MAX_ITEMS} products. `)
  }
  const next = addItem(draft, product.id, quantity)
  return askMore(state, next, `Added ${quantity} × ${product.sku}.`)
}

// user: req.user (a dealer user). rawContext: the previous answer's context.
// -> a Copilot answer: { text, table?, evidence, actions, suggestions, context }
export async function orderAssistantTurn(user, question, rawContext, now = new Date()) {
  const state = await loadState(user, now)
  const text = question.trim()
  const draft = reviveDraft(rawContext, state.catalogueById)

  // A new request (or a draft that no longer holds together).
  if (!draft) {
    const rest = text.replace(/^.*?\border\b/i, '')
    const fresh = { ...EMPTY }
    return findProducts(state.catalogue, rest).length ? onProductText(state, fresh, rest) : askProduct({ ...state, draft: fresh })
  }

  if (CANCEL.test(text)) {
    return {
      text: 'Okay, I cancelled this order request. Nothing was created.',
      suggestions: ['Create an order', 'What should I reorder?', 'How many orders are pending?'],
      actions: [ORDERS_ACTION],
      context: null,
    }
  }

  switch (draft.step) {
    case 'product':
      return onProductText(state, draft, text)

    case 'pick': {
      const choices = draft.choices.map((id) => state.catalogueById.get(id))
      const n = text.match(/^\s*#?(\d{1,2})\s*$/)
      const narrowed = n ? [] : findProducts(choices, text)
      const picked = n ? choices[Number(n[1]) - 1] : narrowed.length === 1 ? narrowed[0] : null
      if (picked) return askQuantity({ ...state, draft }, picked)
      return onProductText(state, draft, text) // a new description: search the whole catalogue again
    }

    case 'quantity': {
      const product = state.catalogueById.get(draft.pending)
      const quantity = readQuantity(text)
      if (quantity === null) return askQuantity({ ...state, draft }, product, "Sorry, I didn't catch the quantity. ")
      return onQuantity(state, draft, product, quantity)
    }

    case 'more':
      if (DONE.test(text)) return askConfirm(state, draft)
      if (YES_MORE.test(text) && !findProducts(state.catalogue, text.replace(YES_MORE, '')).length) return askProduct({ ...state, draft })
      return onProductText(state, draft, text.replace(YES_MORE, ''))

    case 'confirm': {
      if (REMOVE.test(text)) {
        const [target] = findProducts(draft.items.map((i) => state.catalogueById.get(i.productId)), text.replace(REMOVE, ''))
        if (!target) return askConfirm(state, draft, 'Which product should I remove? Use its SKU. ')
        const next = { ...draft, items: draft.items.filter((i) => i.productId !== target.id) }
        return next.items.length ? askConfirm(state, next, `Removed ${target.sku}. `) : askProduct({ ...state, draft: { ...EMPTY } }, `Removed ${target.sku}; the order is empty now. `)
      }
      if (YES_MORE.test(text)) return askProduct({ ...state, draft })
      const status = SUBMIT.test(text) ? 'submitted' : SAVE_DRAFT.test(text) ? 'draft' : null
      if (!status) return askConfirm(state, draft, 'Please choose: submit, save as draft, or cancel. You can also say "add another product" or "remove <SKU>". ')

      const order = await createOrder(user, { type: 'order', status, items: draft.items })
      return {
        text: status === 'submitted'
          ? `Done. Order ${order.id} (${money(order.total)}) was submitted to the manufacturer for approval. You'll be notified when they respond.`
          : `Done. Order ${order.id} (${money(order.total)}) was saved as a draft. You can review and submit it from Orders.`,
        evidence: [`Order ${order.id}`],
        actions: [ORDERS_ACTION],
        suggestions: ['Create an order', 'How many orders are pending?'],
        context: null,
      }
    }

    default:
      return askProduct({ ...state, draft: { ...EMPTY } })
  }
}
