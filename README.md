# Grannis Kitchen Customer Retention CRM

**Start here if you're picking this project back up.** This file is both
the setup reference and the orientation doc — read §1–2 to understand what
this is and where it stands, then use the rest as a practical reference.

## 1. What this is

Grannis Kitchen is a supplements/health-food business running a
phone-based call center to retain and reactivate customers. This CRM exists
to answer five questions automatically, every day, without spreadsheets:

1. **Who should we call today?**
2. **Which agent should call them?**
3. **Why are we calling this customer?**
4. **When should we call them again if they don't order?**
5. **How much revenue is the call center generating?**

It's not a contact list. It ingests customer/order history, scores and
segments customers, builds a balanced daily calling queue per agent
(~130 leads/agent), captures what happened on every call, automatically
schedules the next contact based on the outcome, and attributes revenue
back through Agent → Customer → Call → Product → Order.

Two roles use it:
- **Admin** — manages agents, assignments, campaigns, settings, reporting.
- **Agent** — works their daily queue, logs calls, handles callbacks.

The original spec is `grannis_kitchen_crm_claude_spec (2).html` in this
directory if you need to check an exact requirement.

## 2. Current status: all planned phases complete

Built phase-by-phase, in an order chosen deliberately: **core CRM logic
first against realistic dummy data, Shopify integration last** (the spec
itself lists Shopify second, but building the calling/assignment/dashboard
workflow before wiring a live commerce integration meant every other phase
could be tested end-to-end immediately, without waiting on external
credentials).

| # | Phase | Status |
|---|-------|--------|
| 1 | Foundation & Authentication | ✅ Done |
| 2 | Customer & Order Data Foundation (dummy data) | ✅ Done |
| 3 | Status & Calling Engine | ✅ Done |
| 4 | Segmentation & RFM/Priority Scoring | ✅ Done |
| 5 | Daily Assignment Engine | ✅ Done |
| 6 | Agent Dashboard | ✅ Done |
| 7 | Admin & Management Dashboard | ✅ Done |
| 8 | Campaigns & Revenue Attribution | ✅ Done |
| 9 | Product Recommendations | ✅ Done |
| 10 | CSV Import | ✅ Done |
| 11 | Shopify Integration | ✅ Built, ⚠️ not live-tested (see §6) |
| 12 | Advanced Automation (AI recs, predictive analytics, dialer/WhatsApp) | ⛔ Not started — deliberately deferred |

Since the initial 11 phases, these rounds of polish have also landed:
- Status filters on both the admin customer list and the agent queue.
- In-place customer detail editing (name/phone/email/address/city), with
  phone-uniqueness validation and an audit-log entry.
- A full accessibility pass: text contrast, form labels, focus indicators,
  and a **fully custom-built dropdown component**
  (`src/components/themed-select.tsx`) — native `<select>` popups turned
  out not to respect page theming in this environment, so the status
  filters use a div-based listbox instead, to *guarantee* correct
  dark-mode rendering rather than hope the browser cooperates.
- A working **light/dark theme toggle** (header, both roles), persisted
  per browser, defaulting to OS preference on first visit.
- Copy-to-clipboard on phone/address on the customer detail page.
- The call-log form now clears itself after a successful save.
- **Follow Up supports an exact date/time picker**, not just the default
  recontact interval — whatever the agent picks becomes the callback's due
  time, so it shows up in their Callbacks list at that exact moment.

**Phase 12 (Advanced Automation)** was left out because it's vague enough
in the spec that building it now would mean guessing requirements rather
than implementing them — pick a concrete piece (e.g. "predict churn" or
"WhatsApp reminders") when there's a real target.

## 3. Getting started

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` and fill in the values:

   ```bash
   cp .env.example .env
   ```

   - `DATABASE_URL` — a PostgreSQL connection string. For local development
     without installing Postgres yourself, run `npx prisma dev` in a separate
     terminal (or with `--detach`) and use the connection string it prints.
   - `AUTH_SECRET` — generate with `openssl rand -base64 32`.
   - `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` — credentials for the first
     admin account created by the seed script.
   - `SHOPIFY_*` — only needed if connecting a real Shopify store (Phase 11).

3. Apply the schema and seed default + dummy data:

   ```bash
   npx prisma db push
   npx prisma db seed
   ```

   (This project uses `db push` rather than `migrate dev` day-to-day — the
   local `prisma dev` shadow database was unreliable in this environment.
   Cut a proper `prisma migrate dev` baseline before a real production
   deployment.)

4. Run the dev server:

   ```bash
   npm run dev
   ```

   Visit [http://localhost:3000](http://localhost:3000) and sign in with the
   seeded admin credentials below. **Restart the dev server after any schema
   change** — its Prisma client singleton is created once at process start
   and won't pick up new models via hot-reload.

### Seeded logins (dummy data)

| Role  | Email                       | Password        |
|-------|------------------------------|------------------|
| Admin | `admin@grannis.kitchen`      | `ChangeMe123!`   |
| Agent | `ali.raza@grannis.kitchen`   | `AgentPass123!`  |

(Four agents are seeded: Ali Raza, Sara Ahmed, Bilal Hussain, Ayesha Malik —
same password. Change these before any non-local deployment.)

200 dummy customers with realistic order history are seeded. Re-running
`npx prisma db seed` is idempotent for status rules, settings, products,
agents and the 200 dummy (`source: SEED`) customers — it deletes and
regenerates them deterministically. CSV-imported and Shopify-synced
customers, campaigns, and audit logs are real data and are never touched by
the seed script.

## 4. Architecture at a glance

**Stack:** [Next.js 16](https://nextjs.org/docs) (App Router, TypeScript,
Tailwind CSS v4) · [Prisma ORM 7](https://www.prisma.io/docs) + PostgreSQL
(via `@prisma/adapter-pg`) · [Auth.js / NextAuth v5](https://authjs.dev)
(Credentials provider, JWT sessions, role-based access).

### Data model (`prisma/schema.prisma`)

| Entity | Purpose |
|--------|---------|
| `User` | Both admins and agents (role-flagged), plus `agentStatus` (active/inactive) |
| `StatusRule` | Configurable call statuses + recontact-day rules (spec §3) |
| `Setting` | Generic key/value config store (daily lead target, lead mix, segment thresholds) |
| `Customer` | Master customer record; `source` tags SEED/CSV/SHOPIFY origin |
| `Product`, `Order`, `OrderItem` | Commerce data |
| `CustomerNote` | Append-only agent/manager notes |
| `CallLog` | Immutable call history — never updated, only appended |
| `Callback` | Auto-scheduled follow-up tasks, tied back to the `CallLog` that created them |
| `DailyAssignment` | One agent's daily allocation of one customer, with a lead category |
| `Campaign`, `CampaignMember` | Targeted campaigns and their membership |
| `ShopifyConnection`, `ShopifySyncLog` | Shopify OAuth state + sync run history |
| `AuditLog` | Important admin actions (reassignment, blacklist changes, bulk imports, edits) |

### Business logic modules (`src/lib/`)

- `calling.ts` — next-contact-date calculation from a status rule
- `customer-aggregates.ts` — recomputes totalOrders/LTV/reorder cycle from `Order` history whenever an order changes
- `scoring.ts` + `customer-scoring.ts` — segment (VIP/Loyal/.../Dormant/Lost/At Risk) + RFM-style priority score, persisted and configurable
- `assignment.ts` — the daily-assignment planning algorithm (ownership preservation → lead-mix quotas → leftover top-up)
- `dashboard-metrics.ts`, `campaign-metrics.ts` — KPI/reporting queries
- `recommendations.ts` — rule-based product cross-sell engine
- `csv-import.ts` — CSV parsing/validation/dedup/phone-normalization
- `shopify/` — OAuth, GraphQL client, sync module (see §6)
- `actions/*.ts` — one Server Actions file per feature area (auth, calls, customers, assignment, campaigns, scoring, settings, agents, import, shopify)
- `dal.ts` — **the** authorization boundary. `src/proxy.ts` only does optimistic redirects; every real check happens here or in a Server Action via `requireRole(...)`.

### Routes

```
src/app/
  login/                          public
  admin/                          admin-only (dashboard, customers[+import,+[id]],
                                   assignments, agents, campaigns[+[id]], reports, settings[+shopify])
  agent/                          agent routes; admins can view these too (queue, callbacks, analytics, customers/[id])
  api/auth/[...nextauth]/         NextAuth handler
  api/shopify/{connect,callback,webhooks}/   OAuth + webhook receiver
```

`src/components/customer-profile-view.tsx` is shared between the admin and
agent customer-detail routes — one component, two URLs. Most other
components are similarly reused rather than duplicated per role.

### Full file map

```
prisma/schema.prisma            Full data model
prisma/seed.ts                  Seeds status rules, settings, admin user; calls seed-dummy-data.ts
prisma/seed-dummy-data.ts       Generates dummy products, agents, customers and orders

src/auth.ts                     NextAuth (Auth.js v5) configuration
src/proxy.ts                    Optimistic auth redirects (Next 16 "Proxy", formerly Middleware)
src/lib/dal.ts                  Data Access Layer — the real, server-side authorization checks
src/lib/prisma.ts               Prisma Client singleton (driver-adapter pattern required in Prisma 7)

src/lib/calling.ts               Next-contact-date calculation
src/lib/customer-aggregates.ts   Recomputes totalOrders/LTV/reorder cycle from Order history
src/lib/scoring.ts               Segment + RFM/priority score formulas (pure functions)
src/lib/customer-scoring.ts      Persists scores; bulk recompute
src/lib/assignment.ts            Daily assignment planning algorithm
src/lib/dashboard-metrics.ts     KPI/agent-performance queries
src/lib/campaign-metrics.ts      Campaign performance queries
src/lib/recommendations.ts       Rule-based product recommendation engine
src/lib/csv-import.ts            CSV parsing/validation/normalization
src/lib/shopify/                 OAuth, GraphQL client, sync module (see §6)

src/lib/actions/*                Server Actions (one file per feature area)
src/components/customer-profile-view.tsx  Shared profile UI used by both /admin and /agent routes
src/components/lead-card.tsx     Agent queue lead card (spec §12 fields, copy-to-clipboard)
src/components/themed-select.tsx Custom listbox dropdown (see §5 — native <select> popups don't theme reliably)

src/app/admin/**                 Admin-only routes (dashboard, customers, assignments, campaigns,
                                  reports, agents, settings, Shopify, CSV import)
src/app/agent/**                 Agent routes (queue, callbacks, my analytics) — admins can view these too
src/app/api/shopify/**           OAuth connect/callback + webhook receiver
```

## 5. Things to know before touching this codebase

These are non-obvious and cost real debugging time to discover — read them
before you hit the same wall:

- **Next.js 16 renamed Middleware to Proxy.** The file is `src/proxy.ts`,
  not `middleware.ts`. Route protection logic is the same idea, new name.
- **Prisma 7 requires a driver adapter.** `new PrismaClient({ connectionString })`
  no longer works — you construct a `PrismaPg` adapter and pass that. See
  `src/lib/prisma.ts`.
- **Use `npx prisma db push`, not `migrate dev`.** The local `prisma dev`
  shadow database repeatedly broke in this environment (P3006 errors on
  reapplying old migrations). `db push` sidesteps the shadow DB entirely.
  Cut a real `migrate dev` baseline before an actual production deploy.
- **Restart the dev server after any schema change.** `src/lib/prisma.ts`
  holds a module-level singleton for HMR; it's constructed once from
  whatever the generated client looked like at that moment, so it won't
  pick up new models until the process restarts. Symptom if you forget:
  `TypeError: Cannot read properties of undefined (reading 'findMany')` on
  a model that definitely exists in the schema.
- **The local dev database caps concurrent connections at 10** (baked into
  the `prisma dev` connection string, not just a client-side pool setting —
  raising the client pool doesn't help). Several dashboard queries used to
  fan out more than that in parallel and would intermittently throw
  `Connection terminated unexpectedly`. Fixed by sequentializing the worst
  offenders (`getCustomerHealth`, `getAgentPerformance`,
  `getCampaignPerformance` loops) — if you add a new page that fires many
  `Promise.all`'d queries, keep this ceiling in mind.
- **Native `<select>` dropdown popups don't respect page CSS**, even with
  `color-scheme: dark` set correctly — confirmed by direct testing
  (computed styles, screenshots, even with real OS-level dark mode forced).
  This is why the status filters use a custom-built listbox
  (`ThemedSelect`) instead of a native `<select>`. Other `<select>`
  elements in the app (outcome picker, agent reassignment) are still
  native — their open-popup styling is browser/OS-dependent, but the
  closed box and all other form chrome is explicitly styled and verified
  (9.45:1 contrast, measured).
- **Seed data phone format is `0XXX-XXXXXXX`** (Pakistani mobile,
  dash-separated) — `normalizePhone()` in `csv-import.ts` canonicalizes to
  this exact format so CSV-imported numbers actually match existing
  customers on re-import instead of silently creating duplicates.
- **Revenue attribution only counts orders traced through a `CallLog`.** An
  order with no `CallLog.resultingOrderId` pointing at it (e.g. a raw
  Shopify sync with no agent call involved) contributes to segment/product
  revenue reports but not to any agent's attributed revenue — that's
  intentional, matching the spec's Agent→Customer→Call→Product→Order chain.
- This project pins `prisma`/`@prisma/client` to `7.10.0` (last stable
  major) rather than the `8.0.0-rc` tagged `latest` on npm.

## 6. Shopify integration — the one asterisk

`src/lib/shopify/` (OAuth flow, Admin GraphQL sync for customers/products/
orders, webhook receiver) is written to Shopify's documented API shape and
passes type-checking and a full build, but **has not been exercised against
a live store**. A Shopify store connected via Claude's own tooling returned
"unavailable for API access" (a billing/plan issue on the store side) when
queried — and that connection uses a different credential system from this
app's own OAuth flow anyway. Before trusting this in production: set
`SHOPIFY_API_KEY` / `SHOPIFY_API_SECRET` / `SHOPIFY_APP_URL` from a real
Shopify Partner app, connect a real store at `/admin/settings/shopify`, and
run a manual sync to verify it end-to-end.

## 7. Where to pick up next

Roughly in order of likely priority:

1. **Get a real Shopify store connected and run a live sync** — the one
   phase that's built but unverified. Needs a Shopify Partner app's
   credentials.
2. **Cut a proper `prisma migrate dev` baseline** before any real
   deployment — the project currently runs on `db push` for local-dev
   convenience only.
3. **Decide on Phase 12 scope** if/when it's wanted — pick specific pieces
   rather than the whole vague bucket at once.
4. **Production hardening**: rotate `AUTH_SECRET` and seeded passwords,
   review rate-limiting on the login/CSV-import/Shopify-webhook endpoints,
   confirm secrets management for wherever this actually deploys.

## 8. Session log (chronological, most recent last)

1. Built all 11 phases (Foundation → Shopify) against seeded dummy data.
2. Fixed a connection-pool exhaustion bug on the admin dashboard.
3. Full accessibility pass — contrast, labels, focus states, then a real
   dark/light theme toggle after finding the native-select dark-mode gap.
4. Added status filters (admin customers + agent queue) and in-place
   customer detail editing with copy-to-clipboard.
5. Fixed the call-log form not resetting after save, and added the Follow
   Up date/time picker — which surfaced and fixed a real bug where new
   callbacks were being closed by the same transaction that created them.
6. Ran a full clean-slate diagnostic (type-check, lint, build, and a
   scripted click-through of every page/role/flow) — no errors found.
7. Fixed `ORDERED` (converted) customers being permanently excluded from
   the calling queue — the status rule had `recontactDays: null` /
   `isCallingEligible: false`, so a conversion was a dead end. Now defaults
   to 30 days and calling-eligible, same as every other non-terminal
   status, and `categorizeCustomer()` routes a resurfaced conversion into
   the "Reorder / High Value" lead category (unless their segment has since
   gone Dormant/Lost, which still takes priority). Verified against the
   live dataset: overdue converted customers now correctly appear in the
   next daily assignment run.
