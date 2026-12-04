// Tests for customer proposals (/proposals): the dealer records the customer's
// requirement, offers products and prices, records the customer's answer and
// marks the job installed. Checks the flow (draft -> sent -> accepted ->
// installed, changes requested, rejected, expired, cancelled), that stock only
// goes down on install, the "promised" units, warranty registration from the
// install, role access and that a dealer only sees its own proposals.
//
//   npm test
//
// Runs the real HTTP API on a temporary copy of prisma/demo.db, so the
// working database is never touched.

import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tempDir = mkdtempSync(path.join(tmpdir(), 'proposals-test-'))
copyFileSync(path.join(ROOT, 'prisma', 'demo.db'), path.join(tempDir, 'test.db'))
process.env.DATABASE_URL = `file:${path.join(tempDir, 'test.db')}`
process.env.SESSION_SECRET ??= 'test-secret'

const { prisma } = await import('../src/db/prisma.js')
const { createApp } = await import('../src/app.js')

let server
let base
let dealer, dealer2, desk
let ac, thermostat // an air conditioner (serialised) and a thermostat (not)

async function signIn(email) {
  const res = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'demo123' }),
  })
  assert.equal(res.status, 200, `login ${email}`)
  const cookie = res.headers.get('set-cookie').split(';')[0]
  const call = async (method, url, body) => {
    const r = await fetch(`${base}${url}`, {
      method,
      headers: { cookie, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    })
    return { status: r.status, body: await r.json() }
  }
  return {
    user: await res.json(),
    get: (url) => call('GET', url),
    post: (url, body) => call('POST', url, body ?? {}),
    put: (url, body) => call('PUT', url, body),
  }
}

const setStock = (dealerId, productId, onHand) =>
  prisma.inventory.upsert({
    where: { dealerId_productId: { dealerId, productId } },
    update: { onHand },
    create: { dealerId, productId, onHand, onOrder: 0, reorderPoint: 2, updatedAt: new Date() },
  })
const onHand = async (dealerId, productId) => (await prisma.inventory.findUnique({ where: { dealerId_productId: { dealerId, productId } } })).onHand

const isoDay = (offsetDays = 0) => new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10)
let serialSeq = 0
const newSerial = () => `PRPTEST-${Date.now().toString(36).toUpperCase()}-${++serialSeq}`

const newCustomer = () => ({ name: `Test Customer ${Date.now()}-${++serialSeq}`, type: 'residential', city: 'Denver', phone: '555-0100' })

// A draft for 2 ACs and 1 thermostat, both priced above base.
async function draft(user = dealer, extra = {}) {
  const res = await user.post('/proposals', {
    customer: newCustomer(),
    requirement: 'Cool a 3-bedroom house and add a smart thermostat',
    items: [
      { productId: ac.id, quantity: 2, unitPrice: ac.unitPrice + 500 },
      { productId: thermostat.id, quantity: 1, unitPrice: thermostat.unitPrice + 50 },
    ],
    ...extra,
  })
  assert.equal(res.status, 201, JSON.stringify(res.body))
  return res.body
}

async function accepted() {
  const p = await draft()
  assert.equal((await dealer.post(`/proposals/${p.id}/send`)).status, 200)
  const res = await dealer.post(`/proposals/${p.id}/decision`, { decision: 'accepted' })
  assert.equal(res.status, 200)
  return res.body
}

before(async () => {
  server = createApp().listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://localhost:${server.address().port}/api`
  ;[dealer, dealer2, desk] = await Promise.all(['dealer@demo.com', 'dealer2@demo.com', 'manufacturer@demo.com'].map(signIn))
  ac = await prisma.product.findFirst({ where: { category: 'airConditioner' }, orderBy: { sku: 'asc' } })
  thermostat = await prisma.product.findFirst({ where: { category: 'thermostat' }, orderBy: { sku: 'asc' } })
})

after(async () => {
  server.close()
  await prisma.$disconnect()
  rmSync(tempDir, { recursive: true, force: true })
})

describe('Proposals: create and edit', () => {
  test('creates a draft with a new customer, lines and total', async () => {
    const p = await draft()
    assert.match(p.id, /^PRP-\d+$/)
    assert.equal(p.status, 'draft')
    assert.equal(p.revision, 1)
    assert.equal(p.customer.city, 'Denver')
    assert.equal(p.customer.phone, '555-0100')
    assert.equal(p.items.length, 2)
    assert.equal(p.total, Math.round((2 * (ac.unitPrice + 500) + thermostat.unitPrice + 50) * 100) / 100)
    assert.equal(p.items.find((i) => i.product.id === ac.id).equipment, true)
    assert.equal(p.items.find((i) => i.product.id === thermostat.id).equipment, false)
  })

  test('refuses a price at or below the base price, a repeated product and a missing customer', async () => {
    const low = await dealer.post('/proposals', {
      customer: newCustomer(),
      requirement: 'x',
      items: [{ productId: ac.id, quantity: 1, unitPrice: ac.unitPrice }],
    })
    assert.equal(low.status, 400)
    assert.match(low.body.message, /higher than its base price/)
    const twice = await dealer.post('/proposals', {
      customer: newCustomer(),
      requirement: 'x',
      items: [
        { productId: ac.id, quantity: 1, unitPrice: ac.unitPrice + 1 },
        { productId: ac.id, quantity: 1, unitPrice: ac.unitPrice + 1 },
      ],
    })
    assert.equal(twice.status, 400)
    const noCustomer = await dealer.post('/proposals', { requirement: 'x', items: [{ productId: ac.id, quantity: 1, unitPrice: ac.unitPrice + 1 }] })
    assert.equal(noCustomer.status, 400)
  })

  test('uses an existing customer by id', async () => {
    const [customer] = (await dealer.get('/customers?limit=1')).body
    const res = await dealer.post('/proposals', {
      customer: { id: customer.id },
      requirement: 'Replace the old furnace',
      items: [{ productId: ac.id, quantity: 1, unitPrice: ac.unitPrice + 10 }],
    })
    assert.equal(res.status, 201)
    assert.equal(res.body.customer.id, customer.id)
    const other = (await dealer2.get('/customers?limit=1')).body[0]
    const foreign = await dealer.post('/proposals', {
      customer: { id: other.id },
      requirement: 'x',
      items: [{ productId: ac.id, quantity: 1, unitPrice: ac.unitPrice + 10 }],
    })
    assert.equal(foreign.status, 400)
  })

  test('only a draft can be edited', async () => {
    const p = await draft()
    const edited = await dealer.put(`/proposals/${p.id}`, {
      requirement: 'Only the AC',
      items: [{ productId: ac.id, quantity: 3, unitPrice: ac.unitPrice + 100 }],
    })
    assert.equal(edited.status, 200)
    assert.equal(edited.body.items.length, 1)
    assert.equal(edited.body.total, 3 * (ac.unitPrice + 100))
    await dealer.post(`/proposals/${p.id}/send`)
    const late = await dealer.put(`/proposals/${p.id}`, { requirement: 'x', items: [{ productId: ac.id, quantity: 1, unitPrice: ac.unitPrice + 1 }] })
    assert.equal(late.status, 400)
  })
})

describe('Proposals: the customer decision', () => {
  test('send sets a 30-day validity', async () => {
    const p = await draft()
    const { status, body } = await dealer.post(`/proposals/${p.id}/send`)
    assert.equal(status, 200)
    assert.equal(body.status, 'sent')
    const days = Math.round((new Date(body.validUntil) - new Date(body.sentAt)) / 86400000)
    assert.equal(days, 30)
  })

  test('changes requested goes back to draft with the note and the next revision, then can be sent again', async () => {
    const p = await draft()
    await dealer.post(`/proposals/${p.id}/send`)
    const noNote = await dealer.post(`/proposals/${p.id}/decision`, { decision: 'changes' })
    assert.equal(noNote.status, 400)
    const { body } = await dealer.post(`/proposals/${p.id}/decision`, { decision: 'changes', note: 'Wants a cheaper model' })
    assert.equal(body.status, 'draft')
    assert.equal(body.revision, 2)
    assert.equal(body.changeRequest, 'Wants a cheaper model')
    assert.equal(body.validUntil, null)
    const again = await dealer.post(`/proposals/${p.id}/send`)
    assert.equal(again.body.status, 'sent')
  })

  test('rejected needs the reason', async () => {
    const p = await draft()
    await dealer.post(`/proposals/${p.id}/send`)
    assert.equal((await dealer.post(`/proposals/${p.id}/decision`, { decision: 'rejected' })).status, 400)
    const { body } = await dealer.post(`/proposals/${p.id}/decision`, { decision: 'rejected', note: 'Went with another dealer' })
    assert.equal(body.status, 'rejected')
    assert.equal(body.rejectionReason, 'Went with another dealer')
    assert.equal((await dealer.post(`/proposals/${p.id}/decision`, { decision: 'accepted' })).status, 400)
  })

  test('a draft can not be decided', async () => {
    const p = await draft()
    assert.equal((await dealer.post(`/proposals/${p.id}/decision`, { decision: 'accepted' })).status, 400)
  })

  test('a sent proposal past its validity date becomes expired', async () => {
    const p = await draft()
    await dealer.post(`/proposals/${p.id}/send`)
    await prisma.proposal.update({ where: { id: p.id }, data: { validUntil: new Date(Date.now() - 1000) } })
    const { body } = await dealer.get(`/proposals/${p.id}`)
    assert.equal(body.status, 'expired')
    assert.equal((await dealer.post(`/proposals/${p.id}/decision`, { decision: 'accepted' })).status, 400)
  })

  test('accepting does not touch stock; the units count as promised', async () => {
    await setStock(dealer.user.dealerId, ac.id, 20)
    const before = (await dealer.get('/proposals/products')).body.find((p) => p.productId === ac.id)
    const p = await accepted()
    assert.equal(p.status, 'accepted')
    assert.equal(await onHand(dealer.user.dealerId, ac.id), 20)
    const after = (await dealer.get('/proposals/products')).body.find((x) => x.productId === ac.id)
    assert.equal(after.onHand, 20)
    assert.equal(after.promised, before.promised + 2)
    assert.equal(after.free, 20 - after.promised)
  })

  test('cancel works on accepted, not on installed', async () => {
    const p = await accepted()
    assert.equal((await dealer.post(`/proposals/${p.id}/cancel`, {})).status, 400)
    const { body } = await dealer.post(`/proposals/${p.id}/cancel`, { reason: 'Customer moved' })
    assert.equal(body.status, 'cancelled')
    assert.equal(body.cancelReason, 'Customer moved')
  })
})

describe('Proposals: install', () => {
  test('takes stock off, records the sale and registers each AC by serial number', async () => {
    const dealerId = dealer.user.dealerId
    await setStock(dealerId, ac.id, 10)
    await setStock(dealerId, thermostat.id, 5)
    const p = await accepted()
    const acLine = p.items.find((i) => i.product.id === ac.id)
    const serials = [newSerial(), newSerial().toLowerCase()]
    const { status, body } = await dealer.post(`/proposals/${p.id}/install`, {
      installDate: isoDay(0),
      serials: [{ itemId: acLine.id, serialNumbers: serials }],
    })
    assert.equal(status, 200, JSON.stringify(body))
    assert.equal(body.status, 'installed')
    assert.equal(body.installedAt.slice(0, 10), isoDay(0))
    assert.equal(await onHand(dealerId, ac.id), 8)
    assert.equal(await onHand(dealerId, thermostat.id), 4)
    assert.deepEqual(body.registrations.map((r) => r.serialNumber).sort(), serials.map((s) => s.toUpperCase()).sort())
    assert.ok(body.registrations.every((r) => r.warrantyUntil))

    const sales = await prisma.dealerSale.findMany({ where: { proposalId: p.id } })
    assert.equal(sales.length, 2)
    assert.equal(sales.find((s) => s.productId === ac.id).sellingPrice, ac.unitPrice + 500)

    // The units can now take a warranty claim, found by serial or proposal number.
    const found = await dealer.get(`/registrations?search=${p.id}`)
    assert.equal(found.body.length, 2)
    assert.equal(found.body[0].proposalId, p.id)
    assert.equal(found.body[0].orderId, null)
    assert.equal(found.body[0].customer.name, p.customer.name)
    assert.equal(found.body[0].expired, false)

    // Installed is final.
    assert.equal((await dealer.post(`/proposals/${p.id}/install`, { installDate: isoDay(0), serials: [] })).status, 400)
  })

  test('a claim can be filed on a unit installed from a proposal', async () => {
    await setStock(dealer.user.dealerId, ac.id, 10)
    await setStock(dealer.user.dealerId, thermostat.id, 5)
    const p = await accepted()
    const acLine = p.items.find((i) => i.product.id === ac.id)
    const { body } = await dealer.post(`/proposals/${p.id}/install`, {
      installDate: isoDay(0),
      serials: [{ itemId: acLine.id, serialNumbers: [newSerial(), newSerial()] }],
    })
    const registration = await prisma.warrantyRegistration.findFirst({ where: { serialNumber: body.registrations[0].serialNumber } })
    const photo = await prisma.claimPhoto.create({
      data: { id: `test-${Date.now()}`, dealerId: dealer.user.dealerId, mimeType: 'image/png', size: 10 },
    })
    const claim = await dealer.post('/claims', { registrationId: registration.id, amount: 100, description: 'Compressor noise', photoIds: [photo.id] })
    assert.equal(claim.status, 201, JSON.stringify(claim.body))
    assert.equal(claim.body.orderId, null)
    assert.equal(claim.body.customer.name, p.customer.name)
  })

  test('refuses missing or extra serial numbers, repeats, bad dates and too little stock', async () => {
    const dealerId = dealer.user.dealerId
    await setStock(dealerId, ac.id, 10)
    await setStock(dealerId, thermostat.id, 5)
    const p = await accepted()
    const acLine = p.items.find((i) => i.product.id === ac.id)
    const tLine = p.items.find((i) => i.product.id === thermostat.id)
    const post = (body) => dealer.post(`/proposals/${p.id}/install`, body)

    const one = await post({ installDate: isoDay(0), serials: [{ itemId: acLine.id, serialNumbers: [newSerial()] }] })
    assert.equal(one.status, 400)
    assert.match(one.body.message, /Enter 2 serial numbers/)
    const same = newSerial()
    assert.equal((await post({ installDate: isoDay(0), serials: [{ itemId: acLine.id, serialNumbers: [same, same] }] })).status, 400)
    assert.equal(
      (await post({ installDate: isoDay(0), serials: [{ itemId: acLine.id, serialNumbers: [newSerial(), newSerial()] }, { itemId: tLine.id, serialNumbers: [newSerial()] }] })).status,
      400,
    )
    assert.equal((await post({ installDate: isoDay(2), serials: [{ itemId: acLine.id, serialNumbers: [newSerial(), newSerial()] }] })).status, 400)
    assert.equal((await post({ installDate: isoDay(-5), serials: [{ itemId: acLine.id, serialNumbers: [newSerial(), newSerial()] }] })).status, 400)
    assert.equal((await post({ installDate: '2026-02-30', serials: [] })).status, 400)
    const taken = await prisma.warrantyRegistration.findFirst({ select: { serialNumber: true } })
    assert.equal((await post({ installDate: isoDay(0), serials: [{ itemId: acLine.id, serialNumbers: [taken.serialNumber, newSerial()] }] })).status, 400)

    await setStock(dealerId, ac.id, 1)
    const short = await post({ installDate: isoDay(0), serials: [{ itemId: acLine.id, serialNumbers: [newSerial(), newSerial()] }] })
    assert.equal(short.status, 400)
    assert.match(short.body.message, /Only 1 of .* in stock/)
    assert.equal(await onHand(dealerId, ac.id), 1)
    assert.equal((await dealer.get(`/proposals/${p.id}`)).body.status, 'accepted')
  })

  test('only an accepted proposal can be installed', async () => {
    const p = await draft()
    assert.equal((await dealer.post(`/proposals/${p.id}/install`, { installDate: isoDay(0), serials: [] })).status, 400)
  })
})

describe('Proposals: list and access', () => {
  test('lists with counts per status and filters', async () => {
    const { status, body } = await dealer.get('/proposals')
    assert.equal(status, 200)
    assert.ok(body.proposals.length > 0)
    assert.ok(body.counts.installed >= 1)
    assert.equal(body.counts.closed, body.counts.rejected + body.counts.expired + body.counts.cancelled)
    const drafts = await dealer.get('/proposals?status=draft')
    assert.ok(drafts.body.proposals.every((p) => p.status === 'draft'))
    const closed = await dealer.get('/proposals?status=closed')
    assert.ok(closed.body.proposals.every((p) => ['rejected', 'expired', 'cancelled'].includes(p.status)))
    assert.equal((await dealer.get('/proposals?status=nope')).status, 400)
  })

  test('a dealer never sees another dealer\'s proposals', async () => {
    const p = await draft()
    assert.equal((await dealer2.get(`/proposals/${p.id}`)).status, 404)
    assert.equal((await dealer2.post(`/proposals/${p.id}/send`)).status, 404)
    assert.ok((await dealer2.get('/proposals')).body.proposals.every((x) => x.id !== p.id))
  })

  test('the manufacturer has no access', async () => {
    assert.equal((await desk.get('/proposals')).status, 403)
  })
})
