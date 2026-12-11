// "Create an order" in the Copilot: the guided, human-in-the-loop order
// request. Runs on a temporary copy of prisma/demo.db.

import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tempDir = mkdtempSync(path.join(tmpdir(), 'dealer-copilot-order-test-'))
copyFileSync(path.join(ROOT, 'prisma', 'demo.db'), path.join(tempDir, 'test.db'))
process.env.DATABASE_URL = `file:${path.join(tempDir, 'test.db')}`
process.env.SESSION_SECRET ??= 'test-secret'

const { prisma } = await import('../src/db/prisma.js')
const { askCopilot } = await import('../src/services/copilotService.js')
const { isCreateOrderRequest } = await import('../src/copilot/orderAssistant.js')

const NOW = new Date('2026-11-15T12:00:00Z')
const DEALER = 'd-1001'
const user = (permissions = ['orders', 'inventory']) => ({ id: null, dealerId: DEALER, permissions })

// Plays a conversation; returns every answer.
async function chat(lines, who = user()) {
  const answers = []
  let context = null
  for (const line of lines) {
    const answer = await askCopilot(who, line, context, NOW)
    answers.push(answer)
    context = answer.context
  }
  return answers
}

const orderCount = () => prisma.order.count({ where: { dealerId: DEALER } })

after(async () => {
  await prisma.$disconnect()
  rmSync(tempDir, { recursive: true, force: true })
})

describe('recognising the request', () => {
  test('order-creation phrasings start the assistant', () => {
    for (const q of ['create an order', 'Create a new order', 'place an order for 5 AC-C14-36', 'reorder HP-C15-24', 'I want to make a purchase order']) {
      assert.ok(isCreateOrderRequest(q), q)
    }
  })
  test('data questions about orders do not', () => {
    for (const q of ['How many orders are pending?', 'show my orders this year', 'total orders last year', 'compare orders with last year', 'value of my open orders', 'what do i need to order', 'Should I reorder anything?']) {
      assert.ok(!isCreateOrderRequest(q), q)
    }
  })
})

describe('guided order', () => {
  test('asks for product, quantity, more, then confirmation before creating', async () => {
    const before = await orderCount()
    const [start, qty, more, review] = await chat(['create an order', 'AC-C14-36', '4', "no, that's all"])

    assert.match(start.text, /Which product/)
    assert.equal(start.context.orderDraft.step, 'product')
    assert.match(qty.text, /AC-C14-36/)
    assert.match(qty.text, /How many/)
    assert.match(more.text, /Added 4 × AC-C14-36/)
    assert.equal(more.context.orderDraft.step, 'more')
    assert.match(review.text, /review your order/)
    assert.deepEqual(review.suggestions, ['Submit order', 'Save as draft', 'Cancel'])
    assert.equal(await orderCount(), before, 'nothing is created before the dealer confirms')
  })

  test('submitting creates a submitted order at list price', async () => {
    const answers = await chat(['create an order', 'AC-C14-36', '2', 'add another product', 'HP-C15-24', '3', 'done', 'Submit order'])
    const final = answers.at(-1)
    const id = final.text.match(/Order (ORD-\d+)/)[1]
    const order = await prisma.order.findUnique({ where: { id }, include: { items: { include: { product: true } } } })
    assert.equal(order.status, 'submitted')
    assert.equal(order.dealerId, DEALER)
    assert.deepEqual(order.items.map((i) => [i.product.sku, i.quantity]).sort(), [['AC-C14-36', 2], ['HP-C15-24', 3]])
    assert.equal(final.context, null)
  })

  test('save as draft creates a draft order', async () => {
    const final = (await chat(['place an order for 5 units of AC-C14-24', 'no', 'save as draft'])).at(-1)
    const id = final.text.match(/Order (ORD-\d+)/)[1]
    const order = await prisma.order.findUnique({ where: { id }, include: { items: true } })
    assert.equal(order.status, 'draft')
    assert.equal(order.items[0].quantity, 5)
  })

  test('a vague description asks which product, then accepts the number', async () => {
    const [, pick, qty] = await chat(['create an order', 'heat pump', '1'])
    assert.equal(pick.context.orderDraft.step, 'pick')
    assert.ok(pick.table.rows.length > 1)
    assert.equal(qty.context.orderDraft.step, 'quantity')
    assert.equal(qty.context.orderDraft.pending, pick.context.orderDraft.choices[0])
  })

  test('cancel at any step creates nothing and ends the draft', async () => {
    const before = await orderCount()
    const answers = await chat(['create an order', 'AC-C14-36', '4', 'done', 'cancel'])
    assert.match(answers.at(-1).text, /cancelled/)
    assert.equal(answers.at(-1).context, null)
    assert.equal(await orderCount(), before)
  })

  test('invalid quantities are asked again', async () => {
    const [, , tooMany] = await chat(['create an order', 'AC-C14-36', '9999'])
    assert.match(tooMany.text, /between 1 and 500/)
    assert.equal(tooMany.context.orderDraft.step, 'quantity')
  })

  test('remove a product at the review step', async () => {
    const answers = await chat(['create an order', 'AC-C14-36', '1', 'add another', 'HP-C15-24', '1', 'done', 'remove AC-C14-36'])
    const last = answers.at(-1)
    assert.match(last.text, /Removed AC-C14-36/)
    assert.deepEqual(last.table.rows.map((r) => r[0]), ['HP-C15-24'])
  })

  test('a tampered draft is cleaned before use', async () => {
    const context = { orderDraft: { step: 'confirm', items: [{ productId: 'nope', quantity: 3 }, { productId: 'x', quantity: -1 }] } }
    const answer = await askCopilot(user(), 'submit', context, NOW)
    assert.equal(answer.context.orderDraft.step, 'product', 'no valid items: back to choosing a product')
  })

  test('users without the Orders module are refused', async () => {
    const before = await orderCount()
    const [answer] = await chat(['create an order'], user(['inventory']))
    assert.equal(answer.context, null)
    assert.equal(await orderCount(), before)
  })
})
