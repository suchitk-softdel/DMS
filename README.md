# Dealers App

The dealer-facing web app of Softdel's **Intelligent Dealer Ecosystem Platform (IDEP)**. HVAC
dealers use it to send orders to their manufacturer, manage stock, sell to customers, register
warranties, file claims and follow their performance, with an in-house AI Copilot. The
manufacturer uses it to approve orders, decide warranty claims and watch its dealer network.

- **Requirements:** [`docs/SRS.md`](docs/SRS.md) (SRS v1.0) is the main document.
- **Project decision:** all AI features (Copilot, Health Score, Forecast, insights) are **our own
  code in the backend**. No third-party AI service, API, key or AI library is used.

## Tech stack

| Part     | Technology                                                        |
| -------- | ----------------------------------------------------------------- |
| Frontend | React 19, Vite, Redux Toolkit, React Router, MUI                  |
| Backend  | Node.js 22, Express 5, Prisma 7                                   |
| Database | SQLite for development and demos (PostgreSQL-ready via Prisma)    |
| Auth     | Session in an httpOnly cookie; role-based access checked on the server |

## Repository layout

| Folder                                         | What it is                                   |
| ---------------------------------------------- | -------------------------------------------- |
| [`dealer-app-frontend/`](dealer-app-frontend/) | The web app (screens, navigation, roles)     |
| [`dealer-app-backend/`](dealer-app-backend/)   | The API, database, demo data and AI logic    |
| [`docs/`](docs/)                               | SRS, guides and PDF documents                |

Each app folder is its own project, with its own `package.json`, `.env` and `node_modules`. The
README inside each folder has the details.

## Quick start

Prerequisites: **Node.js 22+**. Use two terminals.

```bash
# Terminal 1: backend
cd dealer-app-backend
npm install
cp .env.example .env      # then set SESSION_SECRET
npm run dev               # http://localhost:4000/api

# Terminal 2: frontend
cd dealer-app-frontend
npm install
cp .env.example .env      # optional: set VITE_GOOGLE_MAPS_API_KEY for the dealer map
npm run dev               # http://localhost:5173
```

No database setup is needed: on first start the backend copies the ready-made demo database
(`dealer-app-backend/prisma/demo.db`).

**After a `git pull`:** run `npx prisma migrate deploy` in `dealer-app-backend` to apply new
database changes. It keeps your existing data. (`npm run db:reset` restores the original demo data
instead.)

**Files not in git:** `.env` files (secrets, map key) and `dealer-app-backend/uploads/` (claim
photos).

### Demo logins

There are **two roles: Dealer and Manufacturer**. All logins use the password `demo123`.

| Email                   | Role         | Company                      |
| ----------------------- | ------------ | ---------------------------- |
| `dealer@demo.com`       | Dealer       | Summit Comfort Heating & Air |
| `dealer2@demo.com`      | Dealer       | Coastal Climate Solutions    |
| `manufacturer@demo.com` | Manufacturer | Fieldpiece Instruments       |

Each role sees only its own screens, and each dealer sees only its own data.

| Role         | Menu                                                                          |
| ------------ | ----------------------------------------------------------------------------- |
| Dealer       | Home, Copilot, Dealer 360, Orders, Inventory, Warranty, Place Orders          |
| Manufacturer | Order Approvals, Order Details, Warranty Management, Claim Insights           |

## Demo data

The app runs on **2 years of fixed, connected demo data** (1 Nov 2024 – 15 Nov 2026) for the
manufacturer **Fieldpiece Instruments** and its 6 dealers. The catalogue is the 72 Fieldpiece models from the
Warranty Management System (WMS), each with a product photo in `dealer-app-frontend/public/products/`. Dealer,
user and customer names are fictional, and prices are demo values. The data was converted from the earlier HVAC
equipment catalogue by `dealer-app-backend/scripts/convert-to-fieldpiece.js`: every figure keeps the same
proportions, so growth, health scores and forecasts are unchanged.

| Data                   | Amount  |
| ---------------------- | ------- |
| Dealers / users        | 6 / 35 dealer users + 1 manufacturer user |
| Products / customers   | 72 (40 with sales history) / 390 |
| Purchase orders        | ~1,045 (plus ~350 quotes) |
| Warranty registrations | 6,432   |
| Warranty claims        | 100     |
| Audit log entries      | 2,967   |

- **Connected:** Claim → Warranty registration → Order line → Purchase order → Customer → Dealer
  → Manufacturer.
- **Fixed:** the data is never regenerated, so everyone works on the same records.
- **Live on top:** orders and claims entered in the app are processed by the same aggregation
  logic. `npm run db:reset` (in the backend) restores the original data.
- **Checked:** `npm run db:verify` (in the backend) validates every link, the aggregated totals
  and the model outputs against expected results.

## Modules and status

| Module (SRS)                     | Status                                                         |
| -------------------------------- | -------------------------------------------------------------- |
| Login and role-based access      | ✅ Done: two roles (Dealer, Manufacturer), checked on every request |
| Home dashboard (3.1)             | ✅ Done: KPIs, AI insight, quick actions, recent activity      |
| Orders (3.4)                     | ✅ Done: order requests to the manufacturer (quantities only), status groups, search, sorting, quote accept or decline, fulfilment (received into stock), banners for requests and quotes |
| Place Orders                     | ✅ Done: sell from stock to customers, with total, profit and margin |
| Inventory (3.5)                  | ✅ Done: stock status tabs, pricing, best seller and fastest growing products |
| Warranty & Claims (3.7)          | ✅ Done: register units with the serial number from the nameplate (fulfilled orders only); submit claims for registered products with 1–5 photos as proof (JPG/PNG, up to 5 MB each); claims board with aging |
| Dealer 360 (3.3)                 | ✅ Done: tiles, revenue trend, explainable Health Score (weights in the database), territory coverage, recommendations with evidence, timeline |
| Dealer Copilot (3.2)             | ✅ Done: in-house question engine, answers from the 2-year data with evidence; side panel on every screen |
| Order Approvals (manufacturer)   | ✅ Done: network tiles (revenue, pipeline, dealers, active, claims, incentives) and a Google map of dealer locations |
| Order Details (manufacturer)     | ✅ Done: approve with a quote or reject with a reason; approval speed, approval rate, quotes accepted, top dealer |
| Warranty Management (manufacturer) | ✅ Done: review, approve or reject (with reason) and mark claims reimbursed; photo proof shown |
| Claim Insights (manufacturer)    | ✅ Done: claim rate per dealer against the network, risk level, investigations |
| Incentives & Training (3.6)      | ➖ Removed from the menu (project decision); incentives shown as a manufacturer tile; backend data and API kept |
| Sales Coach (3.8)                | ➖ Removed from the menu: customer-based; backend data and API kept |

All modules are covered by automated tests (`npm test` in each folder).

## More information

- [Backend README](dealer-app-backend/README.md): API endpoints, database, demo data, scripts
- [Frontend README](dealer-app-frontend/README.md): structure, configuration, roles
- [Requirement traceability](docs/REQUIREMENT_TRACEABILITY.md): status of every SRS requirement and where it is implemented
- [Screen data guide](docs/SCREEN_DATA_GUIDE.md): where every number on each screen comes from
- [Demo script](docs/DEMO_SCRIPT.md): 11-minute client demo, step by step
- [SRS v1.0](docs/SRS.md): full requirements
- [Technical Guide (PDF)](docs/Dealers_App_Technical_Guide.pdf): architecture, flows, database and calculations, with diagrams
- [Work Report (PDF)](docs/Dealers_App_Work_Report.pdf): summary of the work delivered
- [Copilot Guide](docs/COPILOT_GUIDE.md): how the in-house Copilot works
