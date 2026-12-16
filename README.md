# FuelFlow – Petrol Station Management System

FuelFlow manages the daily operations of a petrol station: staff and roles, fuel types and prices, tanks and pumps, fuel sales with receipts, supplier deliveries, attendant shifts and reconciliation, persistent notifications, a role-aware dashboard and reports with CSV export. Built for the *Software Modeling and Design* assignment.

All money is in **Rwandan francs (RWF)**.

## Features

- **Auth & roles** – JWT login (username or email), `OWNER` / `MANAGER` / `ATTENDANT`, authorisation enforced on the server for every endpoint, server-side logout, instant effect of account deactivation.
- **Fuel types & pricing**, **tanks & inventory** (stock status, history of sales/deliveries), **pumps**.
- **Fuel sales** – atomic, concurrency-safe, server-priced, printable receipt, searchable/paginated history.
- **Suppliers & deliveries** – capacity-checked, transactional stock increase.
- **Shifts** – assignment, start/end with meter readings, reconciliation with discrepancy detection.
- **Notifications** – stored in PostgreSQL, bell with unread badge, full page with filters, read state persisted.
- **Dashboard** (owner/manager vs. attendant views) with a 7-day sales chart; **reports** (sales, by fuel type / attendant / payment, inventory, deliveries, shifts) with date filters and sales **CSV export**.

## Technology

| Layer | Stack |
|---|---|
| Frontend | React 19, TypeScript, Vite 7, Tailwind CSS 4, React Router, TanStack Query, React Hook Form + Zod, Recharts, Lucide |
| Backend | Node.js, Express 4, TypeScript, Prisma 6, PostgreSQL, Zod, JWT (`jsonwebtoken`), `bcryptjs`, Helmet, CORS |
| Tests | Vitest + Supertest (real PostgreSQL test database) |

## Repository structure

```
FuelFlow/
├── backend/
│   ├── prisma/            schema.prisma, migrations/, seed.ts
│   ├── src/
│   │   ├── config/        env validation (Zod)
│   │   ├── db/            Prisma client
│   │   ├── lib/           decimal maths, errors, pagination, CSV, time helpers
│   │   ├── middleware/    authenticate / authorize, validate, error handler
│   │   └── modules/       one folder per feature: *.routes → *.controller → *.service (+ *.schema)
│   └── tests/             Vitest + Supertest suites
├── frontend/src/
│   ├── components/        UI kit, layout, notification bell, modals
│   ├── pages/             one file per screen
│   ├── auth/ lib/         auth context, API client, formatters, types
├── package.json           root convenience scripts
└── README.md
```

Small CRUD modules (`fuel-types`, `pumps`, `suppliers`) keep validation, handlers and service code in one file with section comments, and `dashboard` / `reports` use a routes file (with thin inline handlers) plus a service. The business-critical modules (sales, deliveries, shifts, staff, notifications, tanks) use separate routes / controller / service / schema files.

## Prerequisites

- Node.js ≥ 20.19 and npm
- PostgreSQL 14+ (this project is developed against the Docker container `fuelflow-postgres-1`, Postgres 18, published on **localhost:5434**)

## PostgreSQL setup

FuelFlow uses the existing Docker database **`fuelflow`** (user `fuelflow`, host port `5434`).

FuelFlow keeps its tables in a **dedicated schema** (`software_modeling`), selected through the connection string (`?schema=software_modeling`). Prisma creates the schema on the first migration. To inspect the data: `cd backend && npx prisma studio`, or connect DBeaver/pgAdmin to `localhost:5434`, database `fuelflow`, and open the `software_modeling` schema.

1. Make sure the container is running: `docker ps` (look for `fuelflow-postgres-1`).
2. Create the **separate test database** (required by the tests, never share it with development data):
   ```bash
   docker exec fuelflow-postgres-1 psql -U fuelflow -d postgres -c "CREATE DATABASE fuelflow_sm_test"
   ```
3. Create the environment files (they are git-ignored; only the `.example` templates are committed):
   ```bash
   cp backend/.env.example backend/.env             # set the password in DATABASE_URL and a random JWT_SECRET
   cp backend/.env.test.example backend/.env.test   # same user/password, database fuelflow_sm_test
   ```
   `frontend/.env` is optional (see `frontend/.env.example`).

## Install, migrate, seed, run

```bash
npm run install:all      # installs backend, frontend and root (concurrently)
npm run db:migrate       # prisma migrate deploy -> creates the schema, tables and DB constraints
npm run db:seed          # idempotent development seed
npm run dev              # starts both apps
```

| App | URL |
|---|---|
| Backend API | http://localhost:**4000** (`/api/health`) |
| Frontend | http://localhost:**5173** (proxies `/api` to the backend) |

Individual commands: `npm --prefix backend run dev`, `npm --prefix frontend run dev`. When changing `schema.prisma`, use `npm --prefix backend run prisma:migrate` (needs the `CREATEDB` privilege for Prisma's shadow database).

## Tests and builds

```bash
npm test                 # backend: Vitest + Supertest against fuelflow_sm_test (applies migrations first)
npm run typecheck        # backend + frontend type checks
npm run build            # backend (tsc) + frontend (tsc -b && vite build)
```

Safety: the test setup and the table-wiping helper **abort unless the database name ends in `_test`** and `NODE_ENV=test`, so tests can never clear the development database. Test files run sequentially because they share that database.

## Development accounts (seed – development only)

| Role | Username | Email | Password |
|---|---|---|---|
| Owner | `owner` | owner@fuelflow.test | `Owner@123` |
| Manager | `manager` | manager@fuelflow.test | `Manager@123` |
| Attendant | `attendant1` | attendant1@fuelflow.test | `Attendant@123` |
| Attendant | `attendant2` | attendant2@fuelflow.test | `Attendant@123` |

The seed refuses to run when `NODE_ENV=production`. Never use these credentials outside development. The seed also creates 2 fuel types (Petrol 1,850 RWF/L, Diesel 1,830 RWF/L), 4 tanks (Tank 2 starts below its threshold), 6 pumps (pump 6 out of service), 2 suppliers, 3 deliveries, 6 past shifts with ~50 sales, and an upcoming shift for each attendant. Running it again does not duplicate anything.

Suggested walkthrough: log in as `attendant1` → **My shifts → Start** (e.g. opening meter 125600) → **New sale** → receipt → **End** the shift; log in as `manager` → open the notification bell → **Shifts → Reconcile**; then check **Dashboard**, **Inventory** and **Reports**.

## Main API routes (prefix `/api`)

| Area | Routes (roles) |
|---|---|
| Auth | `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` |
| Dashboard | `GET /dashboard/summary`, `GET /dashboard/sales-chart` (all; attendants see only their own data) |
| Fuel types | `GET /fuel-types` (all) · `POST`, `PATCH /:id` (owner, manager) |
| Tanks / inventory | `GET/POST /tanks`, `GET/PATCH /tanks/:id`, `GET /tanks/:id/history`, `GET /inventory` (owner, manager) |
| Pumps | `GET /pumps` (all) · `POST`, `PATCH /:id` (owner, manager) |
| Suppliers | `GET/POST /suppliers`, `PATCH /suppliers/:id` (owner, manager) |
| Deliveries | `GET/POST /deliveries`, `GET /deliveries/:id` (owner, manager) |
| Sales | `GET /sales`, `GET /sales/:id` (all; attendants own only) · `POST /sales` (attendant) |
| Staff | `GET /staff` (owner full; manager = active attendants only) · `POST`, `PATCH /:id` (owner) |
| Shifts | `GET /shifts`, `GET /shifts/:id` (attendants own only), `GET /shifts/current` (attendant), `POST /shifts` and `/:id/cancel`, `/:id/reconcile` (owner, manager), `/:id/start`, `/:id/end` (the assigned attendant) |
| Notifications | `GET /notifications`, `GET /unread-count`, `PATCH /:id/read`, `PATCH /read-all` (own only) |
| Reports | `GET /reports/sales`, `/sales/summary`, `/sales/export` (CSV), `/inventory`, `/deliveries`, `/shifts` (owner, manager) |

Responses are `{ data, meta? }`; errors are `{ error: { code, message, details? } }` with 400 (validation), 401, 403, 404, 409 (state/duplicate), 422 (business rule), 503 (transaction contention, retry).

## Database relationships

```
FuelType 1──* FuelTank 1──* Pump *──1 FuelType (kept equal to the tank's)
Supplier 1──* FuelDelivery *──1 FuelTank          User(recorder) 1──* FuelDelivery
User(attendant) 1──* Shift 1──* Sale *──1 Pump ;  Sale *──1 FuelType
Shift 1──0..1 ShiftReconciliation *──1 User(reconciler)
User 1──* Notification
```

All foreign keys are `ON DELETE RESTRICT` (except notifications, which belong to their recipient), and records referenced by history are deactivated rather than deleted, so sales and deliveries are always preserved.

**Reconciliation design.** Meter readings and frozen totals live on `Shift` (single source of truth). `ShiftReconciliation` stores only the review: the snapshot compared (meter litres vs. recorded litres, discrepancy, recorded revenue), the note, the reviewer and the time. A unique `shiftId` guarantees at most one reconciliation per shift.

**Meter readings.** `openingMeterReading` / `closingMeterReading` are the station's cumulative pump-totaliser litres. Dispensed litres = closing − opening; discrepancy = dispensed − litres recorded in sales.

## Important business rules

- **Money & rounding.** Amounts are PostgreSQL `Decimal`, computed with `decimal.js` (never floats). `total = quantity × unit price`, rounded **half-up to whole RWF**; litres keep 3 decimals. The API returns decimals as strings. The server ignores/rejects any client price or total (`POST /sales` is a strict schema).
- **Price history.** Each sale stores `unitPriceAtSale`; changing a fuel price never alters past sales.
- **Stock safety.** Stock changes through one atomic conditional `UPDATE … WHERE quantity >= x` (sales) or `quantity + x <= capacity` (deliveries) inside the transaction, so concurrent sales cannot oversell. PostgreSQL `CHECK` constraints also forbid negative stock and stock above capacity. A failed sale/delivery rolls everything back, including notifications.
- **Sale rules.** Attendant with their own ACTIVE shift; pump ACTIVE; tank and fuel type active; pump/tank/fuel type consistent. `POST /sales` accepts an optional `idempotencyKey` so retries return the original sale (HTTP 200, `replayed: true`).
- **Shift state machine.** `SCHEDULED → ACTIVE → CLOSED → RECONCILED`, and `SCHEDULED → CANCELLED`. Transitions use guarded updates (`WHERE status = …`), so retries and races get a 409 instead of double-applying. A partial unique index allows only one ACTIVE shift per attendant. Ending a shift takes a lock that waits for in-flight sales, then freezes the totals, so a sale can never slip in after closing. Shifts per attendant cannot overlap in scheduled time (max 16 h). Closing meter ≥ opening meter. A reconciliation **note is required when meters disagree with recorded sales**.
- **Low-stock de-duplication.** `FuelTank.lowStockAlerted` marks an already-notified low-stock episode. When quantity ≤ threshold the flag is flipped with a conditional update and only the caller that flips it creates the notifications; when quantity rises above the threshold the flag resets, so the next drop notifies again. It is also re-evaluated when a tank is created or its threshold changes.
- **Notification recipients.** Low stock, deliveries, shift started, shift ready for reconciliation → active owners & managers. Shift ended → the attendant. Reconciliation → the attendant and the other owners/managers. Sale recorded → only the selling attendant. Every notification query is scoped to the authenticated user.
- **Staff.** Only owners create/edit accounts and roles; managers cannot create or promote an owner. The last active owner cannot be deactivated or demoted (row-locked check). Deactivation, role change or password reset invalidates the user's tokens immediately.
- **Authentication.** Passwords hashed with bcrypt. The access token (default 8 h, `JWT_EXPIRES_IN`) carries a `tokenVersion`; logout increments it, invalidating all of that user's tokens. Each request re-reads the user, so deactivated accounts are cut off immediately. Records of other users return 404 rather than 403 to avoid revealing they exist.
- **CSV export.** Generated server-side from the same filters as the report, owner/manager only; cells starting with `= + - @` are neutralised against spreadsheet formula injection.

## Known limitations

- No refresh-token flow: a single 8-hour access token stored in `sessionStorage` (the server-side `tokenVersion` limits the damage of a stolen token, but there is no httpOnly cookie/CSRF-hardened session).
- No login rate-limiting or password-reset flow; owners reset passwords by editing the account.
- Notifications use polling (30 s) – no WebSockets/e-mail/SMS by design.
- Meter readings are one station-wide cumulative value per shift, not per pump.
- Reports are owner/manager only; attendants use their own sales history. Large reports are paginated, the CSV export is capped at 50,000 rows.
- Reports/dashboard "today" use a fixed UTC offset (`APP_UTC_OFFSET_MINUTES`, default +2 for Kigali); there is no timezone/DST handling.
- The frontend ships as a single ~880 kB JS bundle (no code-splitting) and the UI has not been through automated browser tests or an accessibility audit.
- Payment methods are metadata only; there is no payment integration.
