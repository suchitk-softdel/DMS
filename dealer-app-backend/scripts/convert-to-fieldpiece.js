// One-time conversion of the demo data from the HVAC equipment catalogue to
// the Fieldpiece catalogue (the 72 models from the Warranty Management System).
//
//   npx tsx scripts/convert-to-fieldpiece.js prisma/demo.db
//   npx tsx scripts/convert-to-fieldpiece.js dev.db
//
// Every one of the 40 HVAC products takes the place of one Fieldpiece model
// with a similar role (see PRODUCT_MAP). All history moves with it - orders,
// quotes, stock, customer sales, warranty registrations and claims - so every
// screen, chart and model works exactly as before, on Fieldpiece products.
// ALL money (prices, costs, order lines, sales, claims, budgets, incentive
// targets) is multiplied by ONE factor, so every ratio stays exactly the same:
// growth, margins, health scores, forecasts, rankings and the demo stories.
// The factor is the one that brings the 40 prices closest to the Fieldpiece
// list prices (geometric mean of listPrice / oldPrice), so the mapped models
// get scaled prices, not the WMS list prices (those are placeholders there).
// Then the HVAC products are deleted and the aggregates (Sale,
// IncentiveProgress) are rebuilt. Quantities, dates, serial numbers, dealers
// and customers don't change. Running it again does nothing.

import Database from 'better-sqlite3'
import path from 'node:path'

const file = process.argv[2]
if (!file) throw new Error('Usage: tsx scripts/convert-to-fieldpiece.js <sqlite file>')
const dbPath = path.resolve(file)

// Fieldpiece model code -> DMS category, from the WMS product categories.
// Thermometers and accessories are not serialised (no warranty registration);
// see EQUIPMENT_CATEGORIES in src/constants/domain.js.
const CATEGORY_OF = Object.fromEntries(
  Object.entries({
    clampMeters: ['ACH4', 'SC440', 'SC640', 'SC680', 'SC480', 'SC260'],
    manifolds: ['GS322F', 'GS422F', 'GS434F', 'SM380V', 'SM480V', 'SM482V', 'SM382V'],
    jobLink: ['JL3PR', 'JL3RH', 'JL3KH6', 'JL3KM2', 'JL3KR4', 'JL3LC', 'JL3MN', 'JL3PC'],
    vacuumRecovery: ['HV1', 'VC1', 'VP87', 'MR45', 'MG44', 'VC1G', 'VC2G', 'VP67', 'VP833', 'VPX7'],
    leakDetectors: ['DR58', 'DRX3', 'DR82'],
    scales: ['SR47', 'SRS3', 'SRS1'],
    airflow: ['STA2', 'AAV3', 'ASP2', 'PRH2', 'SDMN5', 'SDMN6'],
    electricalTesters: ['HS33', 'HS36', 'LT17A', 'SMG5', 'SNCV1'],
    thermometers: ['SPK1', 'SPK2', 'SPK3', 'ST4', 'TC24', 'TC48', 'ATB1', 'ATC1R', 'ATWB1', 'SIG1'],
    combustion: ['CAT45', 'CAT85', 'CATPR', 'SCM4', 'SOX3'],
    accessories: ['ADK7', 'ANC1', 'ANC11', 'ANC18', 'BG36', 'BG44', 'HR1B', 'HR3L', 'S365'],
  }).flatMap(([category, codes]) => codes.map((code) => [code, category])),
)

// HVAC product id -> Fieldpiece model code. Within a group the dearest HVAC
// product gets the dearest model. Serialised equipment maps to serialised
// models, the rest to thermometers and accessories, so the warranty data stays
// valid. Whole categories move together, so category incentives still work:
//   air conditioners -> Job Link probes      air handlers -> manifolds
//   furnaces         -> clamp meters         heat pumps   -> vacuum pumps
//   thermostats, IAQ -> thermometers         parts        -> accessories (+2 thermocouples)
const PRODUCT_MAP = {
  'p-008': 'JL3KH6', 'p-007': 'JL3KR4', 'p-006': 'JL3PC', 'p-005': 'JL3KM2',
  'p-004': 'JL3PR', 'p-003': 'JL3RH', 'p-002': 'JL3MN', 'p-001': 'JL3LC',
  'p-024': 'SM482V', 'p-023': 'SM480V', 'p-022': 'SM382V', 'p-021': 'SM380V',
  'p-020': 'SC680', 'p-019': 'SC480', 'p-018': 'SC640', 'p-017': 'SC440', 'p-016': 'ACH4', 'p-015': 'SC260',
  'p-014': 'MR45', 'p-013': 'VP87', 'p-012': 'VPX7', 'p-011': 'VP67', 'p-010': 'VP833', 'p-009': 'MG44',
  'p-032': 'SIG1', 'p-030': 'ST4', 'p-031': 'SPK3', 'p-029': 'TC24',
  'p-028': 'ATWB1', 'p-027': 'TC48', 'p-026': 'SPK2', 'p-025': 'SPK1',
  'p-040': 'ATC1R', 'p-039': 'ATB1', 'p-038': 'ANC1', 'p-035': 'ANC11',
  'p-036': 'BG36', 'p-033': 'HR1B', 'p-034': 'HR3L', 'p-037': 'S365',
}

// Claim descriptions: each HVAC fault becomes a fault of the tool that took
// the product's place.
const CLAIM_TEXT = {
  'Compressor failure, unit not cooling': 'Probe will not power on',
  'Condenser fan motor failed': 'Bluetooth connection keeps dropping',
  'Refrigerant leak in outdoor coil': 'Pressure reading drifts from the reference gauge',
  'Blower motor failure': 'Display stays blank after power on',
  'Control board fault': 'Wireless link to the probes fails',
  'Evaporator coil leak': 'Valve leaks at the manifold body',
  'Heat exchanger crack found on inspection': 'Jaw cracked, does not close fully',
  'Ignition control lockout': 'Amp reading out of tolerance',
  'Inducer motor failure': 'Rotary switch fault, wrong mode selected',
  'Compressor not starting': 'Pump motor will not start',
  'Defrost control board failure': 'Oil leak from the pump housing',
  'Reversing valve stuck in cooling mode': 'Cannot pull down to the rated micron level',
}

// Sales Coach opportunities: the same deals, as tool purchases.
const OPPORTUNITY_TEXT = {
  'Furnace replacement before winter': ['Heating-season tool refresh', 'Technicians need new clamp meters and combustion tools before the heating season'],
  'Heat pump conversion': ['Heat pump service kit', 'Contractor is adding heat pump installs; needs vacuum pumps and micron gauges'],
  'Indoor air quality upgrade': ['Airflow test kit', 'Wants airflow and temperature tools to diagnose comfort complaints'],
  'Multi-unit HVAC retrofit': ['Fleet tool rollout', 'Equip every service van with wireless manifolds and Job Link probes'],
  'Preventive maintenance contract': ['Maintenance crew kits', 'Annual tool kits for the preventive maintenance team'],
  'Rooftop unit upgrade': ['Commercial service kits', 'Commercial rooftop crew needs wireless manifolds and Job Link probes'],
  'Smart thermostat and zoning': ['Thermometer restock', 'Restock thermometers and thermocouples for new technicians'],
  'Whole-home system replacement': ['New technician starter kits', 'Starter kits for new hires: manifold, clamp meter and vacuum pump'],
}

const round2 = (v) => Math.round(v * 100) / 100
// 2 significant figures, for incentive targets: 312,345 -> 310,000.
const roundNice = (v) => {
  const p = 10 ** (Math.floor(Math.log10(v)) - 1)
  return Math.round(v / p) * p
}

const db = new Database(dbPath)
db.pragma('foreign_keys = OFF')

if (!db.prepare("SELECT 1 FROM Product WHERE id = 'p-001'").get()) {
  console.log(`${file}: already on the Fieldpiece catalogue, nothing to do.`)
  process.exit(0)
}
const missing = Object.values(PRODUCT_MAP).filter((code) => !db.prepare('SELECT 1 FROM Product WHERE sku = ?').get(code))
if (missing.length) throw new Error(`Fieldpiece models missing (run prisma migrate deploy first): ${missing.join(', ')}`)

db.transaction(() => {
  // One factor for all money (see the top of the file).
  const pairs = Object.entries(PRODUCT_MAP).map(([oldId, code]) => [
    db.prepare('SELECT unitPrice FROM Product WHERE id = ?').get(oldId).unitPrice,
    db.prepare('SELECT unitPrice FROM Product WHERE sku = ?').get(code).unitPrice,
  ])
  const F = Math.exp(pairs.reduce((sum, [oldPrice, listPrice]) => sum + Math.log(listPrice / oldPrice), 0) / pairs.length)

  // 1. Categories and names of the 72 models (the manufacturer is now
  //    Fieldpiece, so the name doesn't repeat it).
  for (const [code, category] of Object.entries(CATEGORY_OF)) {
    db.prepare("UPDATE Product SET category = ?, name = replace(name, 'Fieldpiece ', '') WHERE sku = ?").run(category, code)
  }

  // 2. Move every HVAC product's history onto its Fieldpiece model.
  for (const [oldId, code] of Object.entries(PRODUCT_MAP)) {
    const old = db.prepare('SELECT * FROM Product WHERE id = ?').get(oldId)
    const next = db.prepare('SELECT * FROM Product WHERE sku = ?').get(code)
    const f = F
    // Price, cost and pack size of the product it replaces, scaled.
    db.prepare('UPDATE Product SET unitPrice = ?, unitCost = ?, packSize = ? WHERE id = ?').run(round2(old.unitPrice * F), round2(old.unitCost * F), old.packSize, next.id)

    const move = (table, scaled = []) => {
      const set = ['productId = @next', ...scaled.map((c) => `${c} = ROUND(${c} * @f, 2)`)].join(', ')
      db.prepare(`UPDATE "${table}" SET ${set} WHERE productId = @old`).run({ next: next.id, old: oldId, f })
    }
    move('OrderItem', ['unitPrice'])
    move('DealerSale', ['basePrice', 'sellingPrice'])
    move('ProposalItem', ['unitPrice'])
    move('Claim', ['amount'])
    move('Inventory')
    move('WarrantyRegistration')
    db.prepare('DELETE FROM Sale WHERE productId = ?').run(oldId) // rebuilt below
    db.prepare('DELETE FROM Product WHERE id = ?').run(oldId)
  }

  // 3. Totals follow their lines.
  db.prepare('UPDATE "Order" SET total = ROUND(COALESCE((SELECT SUM(quantity * unitPrice) FROM OrderItem WHERE orderId = "Order".id), 0), 2)').run()
  db.prepare('UPDATE Proposal SET total = ROUND(COALESCE((SELECT SUM(quantity * unitPrice) FROM ProposalItem WHERE proposalId = Proposal.id), 0), 2)').run()

  // 4. Texts, and money that isn't tied to one product.
  for (const [from, to] of Object.entries(CLAIM_TEXT)) db.prepare('UPDATE Claim SET description = ? WHERE description = ?').run(to, from)
  for (const [from, [title, need]] of Object.entries(OPPORTUNITY_TEXT)) {
    db.prepare('UPDATE Opportunity SET title = ?, need = ?, budget = ROUND(budget * ?, 0) WHERE title = ?').run(title, need, F, from)
  }

  const programs = db.prepare('SELECT * FROM IncentiveProgram').all()
  for (const p of programs) {
    let milestones = JSON.parse(p.milestones)
    if (p.metric === 'revenue') milestones = milestones.map((m) => ({ target: roundNice(m.target * F), payout: roundNice(m.payout * F) }))
    db.prepare('UPDATE IncentiveProgram SET milestones = ? WHERE id = ?').run(JSON.stringify(milestones), p.id)
  }
  db.prepare("UPDATE IncentiveProgram SET name = 'Vacuum Pump Push', productCategory = 'vacuumRecovery', description = replace(replace(description, 'heat pumps', 'vacuum pumps'), 'heat pump', 'vacuum pump') WHERE productCategory = 'heatPump'").run()
  db.prepare("UPDATE IncentiveProgram SET name = 'Q4 Clamp Meter Pre-Season', productCategory = 'clampMeters', description = replace(replace(description, 'furnaces', 'clamp meters'), 'furnace', 'clamp meter') WHERE productCategory = 'furnace'").run()

  db.prepare(`UPDATE Manufacturer SET name = 'Fieldpiece Instruments', headquarters = 'Orange, CA', warrantyYears = 1, productLines = ?`).run(
    JSON.stringify(['Clamp meters', 'Digital manifolds', 'Job Link probes', 'Vacuum and recovery', 'Leak detectors', 'Refrigerant scales', 'Airflow', 'Electrical testers', 'Thermometers', 'Combustion analyzers', 'Accessories']),
  )

  const left = db.prepare("SELECT COUNT(*) AS c FROM Product WHERE id LIKE 'p-0%'").get().c
  if (left) throw new Error(`${left} HVAC products are still there`)
  console.log(`Money scale: ${F.toFixed(4)}`)
})()
db.pragma('foreign_keys = ON')
const broken = db.pragma('foreign_key_check')
db.close()
if (broken.length) throw new Error(`Broken links: ${JSON.stringify(broken.slice(0, 5))}`)

// 5. Rebuild the aggregate tables from the moved records.
process.env.DATABASE_URL = `file:${dbPath}`
const { refreshAllAggregates } = await import('../src/services/aggregationService.js')
const { prisma } = await import('../src/db/prisma.js')
await refreshAllAggregates()
await prisma.$disconnect()
console.log(`${file}: converted to the Fieldpiece catalogue.`)
