# GK Reorder CRM: design and build plan

Based on: docs/REQUIREMENTS.md v7 (17 Oct 2026), the code on branch `feature/reorder-engine` (commit 9042fd4), and the Next.js 16.3.6 guides in `node_modules/next/dist/docs/` (proxy, authentication, mutating-data, data-security, testing, serverActions config).
Status: PLAN ONLY. No code has been changed. Nothing here is built until you say "go" for a specific task (ground rule 3).
**Revision 2 (19 Oct 2026, owner correction):** the CRM on Railway is LIVE and holds REAL customers, orders and call history; one agent uses it every day; `admin@grannis.kitchen` is the real Owner account and must keep working; Railway is NOT connected to GitHub, and releases are done manually with the Railway CLI from another laptop. Nothing is deployed from this branch. Therefore this plan is strictly additive: **no step deletes or overwrites live data or users**, every migration is additive, and nothing is released without the release gate in section 13.

---

## 0. Summary in plain words

**What exists today.** A working call-centre CRM built before these requirements: customers, orders, agents, a daily list of 130 customers per agent, call logging, callbacks, campaigns and a Shopify connection. It has only two kinds of user (Admin, Agent). **It is live on Railway with real customers, real orders and real call history, and one agent works in it every day.** It was first built on sample data, but the live database now holds real data, so every change in this plan is additive and the live agent's workflow must keep working at every step.

**The main problem.** The current system *invents* orders. When an agent records "Ordered", the CRM creates a fake "delivered" order. Your requirements say the opposite: the real orders come from etaps through the daily and weekly report, and a call only creates a *pending sale* that is later confirmed by the matching etaps order. This is the biggest change, and almost everything else (commission, reorder timing, who may be contacted) depends on it.

**What has to be built, in plain terms.**
1. A reliable way to load etaps reports (daily and weekly), check them, and never load a wrong-day or wrong-format file by accident.
2. Pending sales that become confirmed or expired by matching etaps orders.
3. One "may we contact this person?" rule (Stop list, recent order, pending sale, recently called, and so on) that can also explain why someone was excluded.
4. Four roles (Owner, Manager, Agent, WhatsApp operator) with permissions checked on the server.
5. Settings screens so no business number is hard-coded (replacement limit, pause days, duty hours, and so on).
6. A calendar (working days, holidays, Sundays, the WhatsApp operator working Sundays) in Pakistan time.
7. The agent call screen (popup, copy number, big outcome buttons, next customer automatically, undo).
8. Later: WhatsApp file, old call-log import, best-time-to-call learning, capacity planning with money values.

**What can be built before we have the real etaps files.** Roles, calendar, phone-number rules, settings, Stop list, pending sales, the contact rule, the agent call screen, security fixes. **What needs the real files:** the exact column names and status words in the reports, the Created By usernames, how product text looks, the call-log export, and the WhatsApp bulk-sender format. The report loader is built with a changeable "column mapping" so a different real export needs only a mapping change.

**Security problems found in the current code** (all confirmed by reading it): no login lockout, a login timing leak, any agent can open and edit any customer, unvalidated numbers, two admins can double-assign, no password change or reset, no tests at all, no security headers, and dates use the server's clock instead of Pakistan time. All have fixes in this plan (section 15).

**How the live system is protected (revision 2).**
- Nothing in this plan deletes customers, orders, calls, notes, products or users. Sample or demo rows, if any exist in the live database, stay and are only flagged.
- Every database migration only adds (tables, nullable or defaulted columns, indexes, enum values). I show per table how today's data maps to the new model (section 3.5) and which migrations deserve extra care (section 3.6).
- The existing `ADMIN` role is treated as Owner by the code, with no change to the user row, so `admin@grannis.kitchen` keeps working. `AGENT` stays Agent.
- New behaviour is switched on step by step with settings ("switches"), each one a separate decision by you, so the live agent keeps the current screens until you approve each change (section 13.6).
- Nothing is released until a release gate is passed: a fresh backup on two devices, a successful test restore on this PC, and a comparison of the live code with the code being released (section 13.2). A backup script (`scripts/backup-db.ps1`, task T0a) is planned for this.
- I never connect to the live database, never deploy and never ask for its address. You (or I with your explicit OK for one named command) run the backup and the release from the laptop that has the Railway CLI.

**You do not have to read all of this.** Read this summary, section 12 and 12A (build order and what is safe to release), section 13 (release gate and backup), section 14 (installing the database on your computer) and section 16 (my questions). The rest is the detail I will build from.

**Things I could not see and need from you:** the files `CRM_Report_Templates.xlsx` and the two SAMPLE etaps files are mentioned in the requirements but are not in the repository or on this machine as far as I can see; PostgreSQL is not installed on this computer (nor Docker); and I cannot see what code is currently running on Railway (it may differ from the code in this repository, section 13.5).

---

## 1. How to read this plan

- "Exists" means I read it in the code. File and function names are real.
- "Conflict" means the code does something the requirements say it must not.
- Sizes: S = under half a day, M = 1 to 2 days, L = 3 to 5 days, XL = more. These are rough; one task is delivered and reviewed at a time.
- Every task follows the ground rules: branch only, Prisma migrations only, pure functions with tests, server-side permission checks, audit log, settings not hard-coded, run tests + typecheck + lint and show the result.
- Live-system rules (revision 2): additive only; the live agent's workflow keeps working after every task; "safe to deploy" and "must wait for real etaps files" are marked per task in section 12A; no deployment without the release gate in section 13.2. This branch is never deployed by me.

---

## 2. Gap analysis by requirements section

### What the code looks like today (short)
- Models (`prisma/schema.prisma`): `User(role ADMIN|AGENT, agentStatus, onDuty)`, `StatusRule`, `Setting(key, Json)`, `AuditLog`, `Customer`, `Product`, `Order`, `OrderItem`, `CustomerNote`, `CallLog`, `Callback`, `DailyAssignment`, `Campaign`, `CampaignMember`, `ShopifyConnection`, `ShopifySyncLog`.
- Authorization: `src/lib/dal.ts` (`requireSession`, `requireRole`), `src/proxy.ts` (optimistic redirect), `src/auth.ts` (credentials, JWT).
- Business logic: `src/lib/assignment.ts` (`planDailyAssignments`, `generateDailyAssignments`, `categorizeCustomer`), `src/lib/customer-aggregates.ts` (`recomputeCustomerAggregates`), `src/lib/calling.ts` (`computeNextContactDate`), `src/lib/scoring.ts`, `src/lib/customer-scoring.ts`, `src/lib/csv-import.ts` (`normalizePhone`, `parseCustomerCsv`).
- Server Actions: `src/lib/actions/*` (`calls.ts`, `assignment.ts`, `import.ts`, `settings.ts`, `agents.ts`, `customers.ts`, and others).
- Screens: `src/app/admin/*`, `src/app/agent/*`, `src/components/*`.
- Tests: none. Test framework: none.

### Section 1 Goal
| | |
|---|---|
| Exists | Nothing measures the goal. `dashboard-metrics.ts` and `campaign-metrics.ts` count revenue via `CallLog.resultingOrderId`. |
| Must change | Revenue attribution must stop using fake call orders (see 5/6). |
| New | Control group (10 per cent never contacted) and value-based target. Control group is a flag on `Customer` plus reporting, step 6 and 8. |
| Conflict | README says "Revenue attribution only counts orders traced through a CallLog". Requirements say commission is on delivered etaps orders matched to a confirmed pending sale. |

### Section 2 Systems and data flow
| | |
|---|---|
| Exists | Shopify OAuth + sync (`src/lib/shopify/*`, `src/app/api/shopify/webhooks/route.ts`) writes `Order` rows from Shopify (`source SHOPIFY`). |
| Must change | Etaps becomes the single order record. Shopify-synced orders also appear in etaps (invoices `#12xxxx`), so Shopify order sync would create duplicates and double revenue. |
| New | Identity by phone in E.164 (section 4 of this plan). |
| Conflict | **Shopify order sync vs etaps ledger.** Recommend: keep Shopify product/customer sync if wanted, switch OFF Shopify order sync and the `orders/create` webhook once the ledger is live (or, later, use it only as a "live website order" signal as the requirements suggest). Decided by the Owner (Q9): switch the Shopify order sync and webhook off only AFTER the ledger switch is on and the Owner has confirmed that website orders appear in etaps. |

### Section 3 Reports from etaps
| | |
|---|---|
| Exists | Nothing for etaps reports. `prisma/import-real-data.ts` reads a different file (`cust.xlsx`, columns "Invoice No", "Created At", "Status", "Shipping Status", date `DD-MM-YYYY`) once, wipes all data, and does not even store the invoice number. `src/lib/actions/import.ts` imports customers from CSV only. |
| Must change | Never run `import-real-data.ts` again (it deletes every customer, order and agent before inserting); it is replaced by the additive importers in section 13.6 and gets a guard in T0. |
| New | Report upload pipeline (section 5): mapping layer, header and date validation, wrong-day rejection, weekly window check, idempotent upsert by invoice, upload history, warnings screen. Email intake later (build step 7). Note: Next.js Server Actions have a 1 MB request limit by default (`serverActions.bodySizeLimit` in next.config); a 30-day weekly file may be bigger, so set the limit for the upload action or use a Route Handler. |
| Conflict | "Late report" warning and "lists based on older data" banner need a place to store the last good report date (new `ReportUpload`). |

### Section 4 Order rules
| | |
|---|---|
| Exists | `Order(shopifyOrderId, source, customerId, orderDate, totalAmount, deliveryStatus String)`. `normalizePhone` in `csv-import.ts` returns `0XXX-XXXXXXX`. |
| Must change | `Order` needs invoice number, channel, created-by, normalised status, timestamps (shipped, delivered, status updated), flags (replacement, test, synthetic), and `customerId` must allow null (invalid phone). `recomputeCustomerAggregates` must ignore replacement/test/cancelled/returned orders. |
| New | Replacement rule (setting, PKR 250), test-phone list, invalid-phone flag, 24-hour purchase grouping, Created By to channel mapping table (manager-maintained), "unknown source" holding state, product identity code+variant. |
| Conflicts | (a) `deliveryStatus` is a free string with values DELIVERED, RETURNED, DISPATCHED, COD_REFUSED, UNKNOWN or raw Shopify words. (b) No invoice number, no channel. (c) `recomputeCustomerAggregates` counts every order, including returned and cancelled, in `totalOrders`, `lifetimeValue`, `averageOrderValue`, `averageReorderDays`, `lastOrderDate`; only `deliverySuccessRate` looks at status. (d) Shopify sync stores the raw Shopify phone, while the rest of the app uses `0XXX-XXXXXXX`, so the same person can become two customers. (e) `OrderItem.productId` is required but etaps product text is cut off ("See more Products.."), so items are best effort and the order total is the truth. |

### Section 5.1 Dispositions
| | |
|---|---|
| Exists | `StatusRule(key, label, recontactDays, isBlacklist, isCallingEligible, sortOrder)` seeded in `prisma/seed.ts`. Keys: NEW, NOT_INTERESTED, ALREADY_USING, NO_ANSWER, BUSY, FOLLOW_UP, DETAILS_ON_WHATSAPP, ORDER_FROM_WEBSITE, DO_NOT_CALL_AGAIN, ORDERED. Edited in `src/app/admin/settings` via `updateStatusRule` (`src/lib/actions/settings.ts`). |
| Must change | Defaults differ from the requirements. Seeded now vs required: NOT_INTERESTED never recontact vs 60 days; NO_ANSWER 7 days vs next working day, different time window, 3 attempts then 7 days; BUSY 3 days vs same day 2 hours later or next working day; DETAILS_ON_WHATSAPP 30 vs 3; ORDER_FROM_WEBSITE 30 vs 5 (and no commission); ORDERED 30 days and a fake order vs a pending sale; FOLLOW_UP 2 days default vs date and time required. Days are calendar days (`computeNextContactDate` in `src/lib/calling.ts`), must be working days. |
| New | WRONG_NUMBER and COMPLAINT dispositions; fields on the rule: attempts before long pause, long pause days, retry mode, note required, callback required, goes to Stop list (reason), creates pending sale, earns commission; Follow Up preferred call time; Not Interested reason (price, taste, health, other); Already Using product note. |
| Conflict | One status per customer (`Customer.currentStatusKey`) is the only memory of what happened. The new rules need per-call history ("3 no-answers in a row"), which comes from `CallLog`. |

### Section 5.2 Etaps call history import
| | |
|---|---|
| Exists | `CallLog` has `createdAt` only (the time the row was written). |
| Must change | Add `calledAt` (real call time), `result` (CONNECTED, BUSY, NO_ANSWER), `agentId` mapping for old etaps usernames, `isImported`, `importBatchId`. |
| New | Importer (build step 5, needs the real call-log export). |

### Section 5.3 Sales rules
| | |
|---|---|
| Exists | `recordCallOutcome` (`src/lib/actions/calls.ts`). |
| Conflicts | See section 2.1 below. In short: it creates an Order (`source: "SEED"`, `deliveryStatus: "DELIVERED"`), with items, and calls `recomputeCustomerAggregates`. Requirement 5.3 says "The CRM never creates an Order from a call." |
| New | `PendingSale`, matcher, unconfirmed/expired manager list, "call orders with no CRM sale" list, source label per call (system list, own pick, callback, manager-assigned), phone quick-search, reminder to punch the order in etaps. |

### Section 5.4 Disposition settings
| | |
|---|---|
| Exists | Page `src/app/admin/settings`, forms in `src/components/settings-forms.tsx`, actions `updateStatusRule`, `updateDailyLeadTarget`, `updateSegmentThresholds`, all writing `AuditLog` (without old values). |
| Must change | Audit entries must store old and new value. Inputs must be validated (NaN, ranges). |
| New | Settings registry (section 9), owner-only keys, "applies to future calls only" (already true because rules are read at call time and not recomputed). |

### Section 6 Targets and commission
| | |
|---|---|
| Exists | Daily lead count (setting `DAILY_LEAD_TARGET_PER_AGENT`, default 130), `DEFAULT_LEAD_MIX` categories, progress cards on `src/app/agent/page.tsx`. |
| Must change | Progress bar must show claimed (pending), confirmed, delivered against PKR 100k, not call counts. |
| New | Commission report (delivered, final vs still settling), agent return rate, top-up action. |
| Conflict | `dashboard-metrics.ts` agent revenue comes from fake call orders; must be rebuilt on PendingSale + Order. |

### Section 6A Capacity planning
| | |
|---|---|
| Exists | Nothing. `User.onDuty` toggles whether an agent receives leads. |
| New | Basic Capacity card (build step 4: due count vs duty-calendar capacity vs days late), value-based version with the learning step. Owner-only `AgentCost`, margin, overtime rate. HR evidence export without cost figures. |
| Needs | Real daily dials per agent (from `CallLog.calledAt`), duty calendar. |

### Section 7 Who may be contacted
| | |
|---|---|
| Exists | Selection is inline in `generateDailyAssignments`: `blacklisted=false`, `callingEligible=true`, `nextContactDate < end of today`, no PENDING `DailyAssignment`, and `lastOrderDate` null or older than `RECENT_ORDER_GRACE_DAYS` (a constant, 14). |
| Must change | Replace with one pure function `evaluateEligibility` (section 7 of this plan). The 14 is a setting. |
| New | Pending sale rule, any-channel or in-progress order rule, recently called (3 days), website wait, cancelled/returned follow-up group, call-or-WhatsApp-never-both, "explain why excluded" screen. |
| Conflict | Eligibility uses `Customer.lastOrderDate`, which includes fake call orders, returned orders and cancelled orders. |

### Section 7 Stop list
| | |
|---|---|
| Exists | `Customer.blacklisted` + `callingEligible` booleans set from `StatusRule.isBlacklist/isCallingEligible` in `recordCallOutcome`. There is no way to remove a customer from the blacklist except editing data. No reason, no note, no history. |
| New | `StopListEntry` with reason (4 reasons), who/when/note, clear with note, download for owner/manager with audit entry, agents can add (through disposition) but not view or remove. |
| Conflict | `recordCallOutcome` refuses to log a call for a blacklisted customer, but the agent can still open the customer page and edit them. |

### Section 7A Agent-owned customers
| | |
|---|---|
| Exists | `Customer.assignedAgentId`. **`generateDailyAssignments` sets it automatically for whoever gets a customer first** ("Establish/reinforce ownership"), and `assignCustomerToAgent`, `bulkAssignCustomers`, `unassignCustomer` (`src/lib/actions/assignment.ts`) change it. |
| Conflict | Requirements: ownership starts only from a manager's bulk upload of the agent's regular customers; the system must not create ownership; ownership has a 60-day window, day-45 warning, extension with reason, 30-day lock after release. Today's auto-ownership would make every assigned customer "owned". |
| New | `CustomerOwnership` history table, bulk upload with preview and conflict checks, release job, warning list, manager screen. The old `assignedAgentId` is not converted into ownership (it was engine-made, not "regular customers"). |

### Section 7B Agent call workspace
| | |
|---|---|
| Exists | `src/app/agent/page.tsx` (cards: `LeadCard`), `src/app/agent/customers/[id]/page.tsx` -> `CustomerProfileView`, `CallLogForm` (dropdown + notes + duration + product rows), `copy-button.tsx`, `src/app/agent/callbacks/page.tsx`. |
| Must change | Replace page-per-customer with a popup flow. Replace the dropdown with large buttons. Order lines become an optional prefill, not an order. |
| New | Next-unhandled logic, skip, undo (2 minutes), drafts, safety re-check, progress bar, sorting by block. |
| Conflicts | `CustomerProfileView` has no ownership or role check at all (grep found no session/role usage), so any agent who guesses a URL sees any customer. `updateCustomerDetails` lets any agent edit any customer. Requirement: agents see only their own customers, except phone search to log a call. |

### Section 7C Duty hours and calendar
| | |
|---|---|
| Exists | `User.onDuty` boolean (migration `20261013171200_add_agent_on_duty`), `toggleAgentDuty`. All dates use `new Date().getDate()` etc. (server time zone) and day arithmetic uses `86_400_000` ms. |
| New | Duty schedules, closures, per-person overrides, working-day helpers (section 10). |
| Conflict | `today()` is defined separately in `src/lib/actions/assignment.ts` and `src/app/agent/page.tsx`, and `startOfDay` in `src/lib/assignment.ts`, all using the server's local clock. On Railway (UTC) the "day" turns over at 05:00 Karachi, so the list generated at 07:00 is OK but anything between midnight and 05:00 Karachi lands on the wrong date. |

### Section 7D Best time to call
| | |
|---|---|
| Exists | Nothing. |
| New | Record `calledAt`, `result` level, window label from day one (data collection in step 1/4); learning in step 8. |

### Section 8 Roles
| | |
|---|---|
| Exists | `enum Role { ADMIN, AGENT }`; `requireRole("ADMIN")`; `src/proxy.ts` sends non-ADMIN away from `/admin`; `/agent` layout allows AGENT and ADMIN. |
| New | OWNER, MANAGER, WHATSAPP_OPERATOR; permission map; owner-only data. |
| Conflict | Role is baked into the JWT at login (`src/auth.ts` `jwt` callback) and never re-checked, so a demoted or deactivated user keeps access until the token expires. `agentStatus` is checked only at login (and only for AGENT). |

### Section 9 WhatsApp
| | |
|---|---|
| Exists | Nothing. |
| New | Step 6: WhatsApp batches, daily file with configurable columns, operator dashboard, control group, opt-out via Stop list, 7-day credit. Bulk-sender format unknown. |

### Section 10 Intelligence
| | |
|---|---|
| Exists | `scoring.ts` (`computeSegment`, `computePriorityScore`, simple RFM). |
| Plan | Use `priorityScore` as the temporary ranking until the expected-value model exists (step 8). Do not pretend it is expected value. |

### Section 11 Go-live
| | |
|---|---|
| Exists | `prisma/seed.ts` (admin + status rules + settings + 200 dummy customers, 4 demo agents with README passwords), `prisma/import-real-data.ts`. |
| Conflict | `seed.ts` always runs `seedDummyData` (inserts demo data and demo users) and its `upsert ... update:` calls overwrite every `StatusRule` and the three seeded `Setting` rows with the defaults, so running it on the live database would erase the Owner's edited rules and settings. It must never be run against the live database; T0 adds a guard that refuses to run it unless the database host is local. |
| Plan | No "go-live reset". Cut-over is additive (section 13.6). |

### Section 12 Open items
Tracked as questions and dependencies in sections 12 and 16.

### Section 13 Build order
I propose a small reordering (section 12 of this plan): put time, phone, roles and settings first because everything else uses them, and split the very large step 4.

---

### 2.1 Conflicts you listed, verified in the code

| Conflict | Verified? | Where | Detail |
|---|---|---|---|
| `recordCallOutcome` creates fake delivered orders | **Yes** | `src/lib/actions/calls.ts` lines 73 to 111 | `tx.order.create({ source: "SEED", deliveryStatus: "DELIVERED", totalAmount from product prices, items })`, then `recomputeCustomerAggregates`. Also stores `CallLog.resultingOrderId`. |
| `recomputeCustomerAggregates` counts returned/cancelled | **Yes** | `src/lib/customer-aggregates.ts` | All orders count for totals, value, dates and reorder cycle. |
| Role has two values | **Yes** | `prisma/schema.prisma` `enum Role { ADMIN AGENT }` | |
| `deliveryStatus` free string | **Yes** | `Order.deliveryStatus String @default("DELIVERED")` | Default "DELIVERED" is itself dangerous: any order created without a status is treated as delivered. |
| No invoice number or channel on Order | **Yes** | `Order` model | `import-real-data.ts` reads the invoice number (`AggOrder.invoiceNo`) but does not save it. |
| No pending-sale concept | **Yes** | no model | |
| Extra: auto-ownership | Yes | `generateDailyAssignments` | See 7A. |
| Extra: any agent sees/edits any customer | Yes | `CustomerProfileView`, `updateCustomerDetails`, `recordCallOutcome` | No ownership check anywhere. |
| Extra: Follow Up date optional | Yes | `recordCallOutcome` | If the picker is left blank it silently uses the default interval. Requirement: required. |
| Extra: `AuditLog.actorId` required | Yes | schema | System actions (nightly jobs, email intake) have no user; make nullable. |
| Extra: callbacks closed too broadly | Yes | `recordCallOutcome` | `callback.updateMany({ customerId, completed: false })` closes every open callback of that customer, including another agent's. |
| Extra: Shopify phone format | Yes | `src/lib/shopify/sync.ts`, `webhooks/route.ts` | Stores `node.phone` raw. |
| Extra: migrations vs `db push` | Partly | `prisma/migrations` (3 folders) | README says day-to-day work used `db push`, so the migrations may not exactly reproduce `schema.prisma`. I will check this the first time the dev database exists (`prisma migrate diff`, section 14) before adding migrations. |

---

## 3. Proposed data model

Principles (revision 2, live database with real data): **additive only**. A migration may create tables, types and indexes, add nullable or defaulted columns, add enum values, relax a NOT NULL, insert new rows with `ON CONFLICT DO NOTHING`, and fill *new* columns from old ones. It may never drop, rename, retype, truncate, delete, or change an existing value. Old columns and enum values are never removed; they stay as "deprecated" in the schema and the code keeps them consistent while old and new rules overlap. There is no "contract" migration in this plan. Every migration must apply to a database that already has data (ground rule 4); the rules and the review checks are in section 3.6. All timestamps are stored in UTC (`DateTime`); "calendar dates" (`@db.Date`) always mean the Karachi calendar date.

### 3.1 Enums

```prisma
enum Role { ADMIN OWNER MANAGER AGENT WHATSAPP_OPERATOR }   // ADMIN is never removed or rewritten: the code treats it as OWNER
enum OrderChannel { WEBSITE CALL CSR WHATSAPP UNKNOWN }
enum OrderState { OPEN SHIPPED DELIVERED RETURNED CANCELLED UNMAPPED }  // normalised from etaps status text
enum PendingSaleStatus { PENDING CONFIRMED EXPIRED CANCELLED }
enum StopReason { DONT_CALL_AGAIN COMPLAINT WRONG_NUMBER WHATSAPP_STOP }
enum CallResult { CONNECTED BUSY NO_ANSWER }                 // three levels from 7D
enum CallSource { SYSTEM_LIST OWN_PICK CALLBACK MANAGER_ASSIGNED IMPORTED }
enum ReportKind { DAILY WEEKLY }
enum UploadStatus { ACCEPTED ACCEPTED_WITH_WARNINGS REJECTED }
enum EtapsRole { CALL_AGENT CSR WHATSAPP_OPERATOR OTHER IGNORED }
enum DataSource { SEED CSV SHOPIFY ETAPS }                   // ETAPS added
enum PhoneStatus { VALID INVALID }
enum ScheduleScope { AGENTS WHATSAPP USER }
enum ClosureKind { HOLIDAY LEAVE DAY_OFF SHORT_SHIFT }
```
Postgres detail: a new enum value cannot be used in the same transaction that adds it; because no existing user row is rewritten (ADMIN stays ADMIN), this does not matter here. An added enum value cannot be removed later, which is acceptable.

### 3.2 Changed models

**User** (add): `mustChangePassword Boolean @default(false)`, `passwordChangedAt DateTime?`, `sessionVersion Int @default(0)` (to end sessions on password change or reset, and later on role change), `lastLoginAt DateTime?`. (The failed-login counters are in the new `LoginAttempt` table instead of on `User`.) Keep `agentStatus` (active/inactive for every role, not only agents) and `onDuty` (kept as a manual "pull out of rotation now" override; the calendar is the main source). Index `(role, agentStatus)`.

**Customer** (add):
- `phoneE164 String? @unique` (canonical identity, `+92XXXXXXXXXX`), `phoneStatus PhoneStatus @default(VALID)`, `phoneIssue String?`.
- `isTest Boolean @default(false)`, `controlGroup Boolean @default(false)`.
- Pause fields: `callPausedUntil DateTime?`, `whatsappPausedUntil DateTime?`, `pauseReasonKey String?`, `noAnswerStreak Int @default(0)`, `lastConnectedAt DateTime?`, `preferredCallTime String?`.
- Cache fields kept (`totalOrders`, `lifetimeValue`, `lastOrderDate`, `averageReorderDays`, `expectedReorderDate`, `deliverySuccessRate`) but recomputed from "countable" orders (see 5.8). New cache: `lastOrderAnyDate`, `lastOrderState`, `hasOpenOrder`.
- Existing `phone` (`0XXX-XXXXXXX`, unique) stays as the display/local form. `blacklisted`, `callingEligible`, `assignedAgentId`, `currentStatusKey`, `nextContactDate`, `attemptCount` stay for now but are no longer the source of truth (replaced by StopListEntry, eligibility function, CustomerOwnership, CallLog). They are never dropped: they stay as deprecated columns and the code keeps writing them while the old and new rules overlap (section 13.6), so the live agent's current screens and a code rollback both keep working.
- Indexes: `(phoneStatus)`, `(controlGroup)`.

**Order** (add; all nullable or defaulted so existing rows stay valid):
- `invoiceNo String? @unique` (Postgres allows many nulls in a unique column, so old rows without invoice are fine).
- `channel OrderChannel @default(UNKNOWN)`, `createdByUsername String?`, `orderSourceRaw String?`.
- `statusRaw String?`, `state OrderState @default(UNMAPPED)`, `statusUpdatedAt DateTime?`, `shippedAt DateTime?`, `deliveredAt DateTime?`, `cancelReason String?`.
- `deliveryCharges Decimal?`, `paymentMethod String?`, `courier String?`, `productsText String?`, `itemsComplete Boolean @default(false)`.
- `phoneRaw String?`, `phoneIssue String?`.
- Flags: `isReplacement Boolean @default(false)`, `isTest Boolean @default(false)`, `isSynthetic Boolean @default(false)` (the fake call-created orders), `heldReason String?` (e.g. "unknown source").
- `lastUploadId String?` (FK `ReportUpload`), `firstSeenAt`, `lastSeenAt DateTime?`.
- `customerId` becomes nullable (invalid phone rows are kept in the ledger).
- `supersededById String?` (self-reference): used only when a legacy order without invoice number is matched to its etaps order (section 3.5); the legacy row is kept and marked, never deleted.
- Keep `deliveryStatus String` (legacy, Shopify and the current agent screens) permanently; its database default is left unchanged (changing a default is an alteration). New code always sets the value explicitly.
- Indexes: `(channel, orderDate)`, `(customerId, orderDate)`, `(state)`, `(createdByUsername)`, `(lastUploadId)`.

**OrderItem**: no change now. Items are best effort; the order total is authoritative (requirement 4). Add `rawLabel String?` and make `productId` nullable later if the real product text cannot be matched (decision after seeing real files).

**Product** (add): `code String?`, `variant String?`, `sizeLabel String?`, `@@unique([code, variant])`. Existing `sku` like `1353-2` is split into code + variant by the migration (SQL `split_part`), where it matches the pattern.

**CallLog** (add): `calledAt DateTime` (backfilled from `createdAt`), `result CallResult?`, `resultInferred Boolean @default(false)`, `source CallSource?` (null = legacy row, source not recorded), `dispositionNote String?`, `reasonCode String?` (price, taste, health, other), `isImported Boolean @default(false)`, `importBatchId String?`, `etapsAgentName String?`, `voidedAt DateTime?`, `voidedById String?`, `voidReason String?`, `timeWindowKey String?`. `resultingOrderId` is deprecated (written only by the old workflow until the pending-sales switch; old rows keep it forever). Indexes `(customerId, calledAt)`, `(agentId, calledAt)`.
Note on "append-only": voiding is the only update allowed and is audited; all derived state (pauses, streaks) is recomputed from non-voided rows.

**StatusRule** (extend, keeps the name and keys; the UI calls it "Disposition rules"): `retryMode` (`NEXT_WORKING_DAY_OTHER_WINDOW`, `SAME_DAY_LATER_OR_NEXT_DAY`, `FIXED_WORKING_DAYS`, `NONE`), `pauseWorkingDays Int?`, `attemptsBeforeLongPause Int?`, `longPauseWorkingDays Int?`, `noteRequired Boolean`, `reasonRequired Boolean`, `callbackRequired Boolean`, `stopReason StopReason?`, `createsPendingSale Boolean`, `earnsCommission Boolean`, `pausesWhatsapp Boolean`, `isFixedStop Boolean` (Don't Call Again, Complaint, Wrong Number: UI shows no pause box). `recontactDays` stays (read-only legacy).

**DailyAssignment** (extend): `position Int`, `blockKey String?`, `source CallSource`, `reasonText String?`, `skippedUntil DateTime?`, `skipCount Int @default(0)`, `handledAt DateTime?`, `owningAgentId String?`. Add a partial unique index (raw SQL in migration): one `PENDING` row per customer. Status stays a string (PENDING | COMPLETED | CANCELLED | SKIPPED) for now.

**AuditLog**: `actorId` nullable (system jobs), add `before Json?`, `after Json?`, `ip String?`; indexes `(action, createdAt)`, `(createdAt)`. Existing rows untouched.

**Callback** (extend): `dueAt` semantic already `dueDate DateTime`; add `preferredWindow String?`, `movedFrom DateTime?`, `movedReason String?`. Close only the callback that belongs to this agent and customer.

### 3.3 New models

```prisma
model ReportUpload {            // one row per file the manager uploads (or email intake)
  id String @id @default(cuid())
  kind ReportKind
  status UploadStatus
  filename String
  sha256 String                 // same file twice = harmless "already loaded"
  fileStampAt DateTime?         // "12:30 AM 10/17/2026" stamp
  expectedFrom DateTime  expectedTo DateTime   // window we expected
  actualFrom DateTime?  actualTo DateTime?     // window found in the rows
  rowCount Int  createdCount Int  updatedCount Int  unchangedCount Int
  rejectedRows Int  testRows Int  heldRows Int  invalidPhoneRows Int
  warnings Json                 // list of {code, message}
  mappingVersion String         // which column mapping was used
  forcedById String?  forcedNote String?   // manager override of a wrong-day warning
  uploadedById String?  uploadedAt DateTime @default(now())
  raw Bytes?                    // original file kept 90 days for re-checking (Q11), then a nightly job sets it to null; the summary row and issues stay. This is the only automatic deletion in the plan and it removes only our own stored copy of an uploaded file, never business data
  issues ReportRowIssue[]
  @@index([kind, uploadedAt])  @@unique([kind, sha256])
}
model ReportRowIssue { id String @id @default(cuid()); uploadId String; rowNumber Int; invoiceNo String?; code String; message String }

model EtapsUser {                // Created By mapping table (maintained by the MANAGER)
  username String @id           // exactly as it appears in reports, case-insensitive match
  userId String?                // CRM person
  etapsRole EtapsRole?          // null = UNASSIGNED
  firstSeenAt DateTime  firstSeenInUploadId String?
  mappedById String?  mappedAt DateTime?
}
model OrderStatusMap { rawValue String @id /*lower-cased, trimmed*/; state OrderState; note String? }
model TestPhone { phoneE164 String @id; note String?; addedById String; addedAt DateTime @default(now()) }

model PendingSale {
  id String @id @default(cuid())
  customerId String  agentId String
  callLogId String @unique
  expectedPunchDate DateTime @db.Date      // Karachi date
  status PendingSaleStatus @default(PENDING)
  expiresAfter DateTime @db.Date           // expectedPunchDate + grace, frozen at creation so later setting changes do not surprise
  estimatedValue Decimal?  itemsJson Json? // optional prefill, reminder only
  nextPackNeededOn DateTime? @db.Date
  matchedOrderId String? @unique
  matchedAt DateTime?  expiredAt DateTime?  cancelledAt DateTime?  cancelReason String?
  createdAt DateTime @default(now())
  @@index([customerId, status]) @@index([agentId, status]) @@index([status, expiresAfter])
}

model StopListEntry {
  id String @id @default(cuid())
  customerId String  reason StopReason  note String?
  source String                    // DISPOSITION | MANAGER | WHATSAPP_REPLY | IMPORT
  addedById String?  callLogId String?  addedAt DateTime @default(now())
  clearedAt DateTime?  clearedById String?  clearNote String?
  @@index([customerId, clearedAt]) @@index([reason, clearedAt])
  // raw SQL in migration: unique (customerId, reason) WHERE clearedAt IS NULL
}

model CustomerOwnership {
  id String @id @default(cuid())
  customerId String  agentId String
  startedAt DateTime  clockStartedAt DateTime      // last connected call or call sale
  extendedUntil DateTime?  extensionReason String?
  releasedAt DateTime?  releaseKind String?        // WINDOW_EXPIRED | MANAGER | AGENT_LEFT
  releaseReason String?  lockedForAgentUntil DateTime? // 30-day no-retake
  assignedById String  uploadBatchId String?
  @@index([agentId, releasedAt]) @@index([customerId, releasedAt])
  // raw SQL: unique (customerId) WHERE releasedAt IS NULL
}
model OwnershipUpload { id; uploadedById; agentId; fileName; rowCount; acceptedCount; conflictCount; createdAt }

model DutySchedule { id; scope ScheduleScope; userId String?; weekday Int /*0=Mon..6=Sun*/; isWorking Boolean; startMinute Int; endMinute Int
                     @@unique([scope, userId, weekday]) }
model CalendarClosure { id; scope ScheduleScope; userId String?; date DateTime @db.Date; kind ClosureKind; startMinute Int?; endMinute Int?; label String?; createdById String
                        @@index([scope, date]) }

model CallDraft { id; customerId; agentId; payload Json; updatedAt  @@unique([customerId, agentId]) }
model AgentCost { userId String @id; monthlyCost Decimal; effectiveFrom DateTime }   // OWNER ONLY, never selected by manager code
model LoginAttempt { key String @id /*email+ip*/; failures Int; lockedUntil DateTime?; updatedAt DateTime }

// later steps (outline only, designed when we reach them):
// WhatsAppBatch, WhatsAppSend, DailyCapacitySnapshot, CallWindowStats, ProductAlias
```
Owner-only data (`AgentCost`, margin, overtime rate) lives in its own table or setting keys flagged owner-only, and is read only through helpers that need the OWNER permission, so a manager page cannot select it by accident.

### 3.4 Migration order (each is a separate, ADDITIVE `prisma migrate dev --create-only` migration, reviewed by hand; see 3.6)

| # | Migration | What it does | Existing data |
|---|---|---|---|
| M1a / M1b | `roles_expand`, built as two migrations: **M1a** (with T3) = `User` security columns, `LoginAttempt`, `AuditLog.actorId` nullable + before/after/ip; **M1b** (with T4a) = the new `Role` values and the new enums | Add OWNER, MANAGER, WHATSAPP_OPERATOR to `Role`. Add new enums. `AuditLog.actorId` made nullable (relaxes a NOT NULL) + nullable before/after/ip. New nullable or defaulted User security columns. | No row changes. Flag F1. |
| M2 | (none) | **No data migration for roles.** Existing `ADMIN` rows are left exactly as they are; `effectiveRole()` in code maps `ADMIN` to `OWNER` everywhere (permissions, proxy, dal, UI), and `AGENT` stays `AGENT`. New users are created with the new roles. An optional later `UPDATE` of ADMIN to OWNER is NOT part of this plan and would need your separate approval. | `admin@grannis.kitchen` keeps working with the same password hash, same role value, same open sessions. |
| M3 | `phone_e164` | Add `phoneE164`, `phoneStatus`, `phoneIssue` (new columns). Fill them from `phone` in SQL (`0301-1234567` to `+923011234567`); a value that does not match the mobile pattern gets `phoneStatus = INVALID`, `phoneE164` null, and its `phone` untouched. Before creating the unique index, a `DO` block finds rows that would collide, leaves `phoneE164` null on all but the oldest and records them in a new `phone_conflicts` table. No customer is merged, changed or removed. | Valid customers get an E.164 number; invalid and conflicting ones are listed for the manager. Flag F3. |
| M4 | `order_ledger` | New Order columns; `customerId` made nullable (relaxes a NOT NULL); new columns filled from old ones: `state` from `deliveryStatus` (`DELIVERED`->DELIVERED, `RETURNED`/`COD_REFUSED`->RETURNED, `DISPATCHED`->SHIPPED, anything else->UNMAPPED, listed for review); `channel` from `source` (`SHOPIFY`->WEBSITE, `CSV`->UNKNOWN, a `SEED` order that a `CallLog.resultingOrderId` points at->CALL); those call-created orders get `isSynthetic = true`. Add `DataSource.ETAPS`. | Old rows stay in place, unchanged, and keep counting exactly as today until the ledger switch (13.6). Flags F2, F4. |
| M5 | `etaps_tables` | `ReportUpload`, `ReportRowIssue`, `EtapsUser`, `OrderStatusMap` (+ initial rows from the template once seen), `TestPhone` (seed `+923222222222`). | New tables only. |
| M6 | `calls_and_dispositions` | CallLog columns (`calledAt` = `createdAt`), StatusRule columns, add WRONG_NUMBER and COMPLAINT rules with `ON CONFLICT DO NOTHING`. Customer pause fields. | Existing call logs keep working. `calledAt` is copied from `createdAt`; `result` is inferred (NO_ANSWER->NO_ANSWER, BUSY->BUSY, any other disposition->CONNECTED) and marked `resultInferred = true`. The existing `StatusRule` rows are NOT changed: only new nullable columns are added and the two new rules (WRONG_NUMBER, COMPLAINT) are inserted only if absent. The new default pause values are applied only when the Owner presses "apply the agreed defaults" in Settings (T9), so rules the Owner has edited are never overwritten. Flag F5. |
| M7 | `stop_list_pending_sales` | `StopListEntry` (+ partial unique), `PendingSale`; one DONT_CALL_AGAIN entry added per `Customer.blacklisted = true`, note "migrated". | Blacklisted customers stay blocked; nobody is unblocked. Flag F6. |
| M8a / M8b | `ownership_calendar`, built as two migrations: **M8a** (with T17) = `DutySchedule`, `CalendarClosure` only; **M8b** (with T12/T14) = everything else listed here | `CustomerOwnership`, `OwnershipUpload`, `DutySchedule` (+ default rows: agents Mon to Sat 09:00 to 18:00, operator 7 days, hours TBD), `CalendarClosure`, `DailyAssignment` new columns, `CallDraft`, `AgentCost` (`LoginAttempt` now comes with M1a in T3). The partial unique index "one PENDING assignment per customer" is created only if the live data has no violation (conditional `DO` block); otherwise it is skipped, the violations are listed, and the rule is enforced in code until they clear naturally. | Existing `assignedAgentId` values are NOT turned into ownership (they were set by the old engine, not by a manager list; see 7A). Flag F7. |
| (no M9) | There is **no** cleanup migration. | Deprecated columns and the `ADMIN` role value stay forever. | Nothing is dropped. |

How existing data is preserved: no migration deletes or alters an existing value; the only data-writing statements fill NEW columns or insert NEW rows; unique indexes are created only after conflicts are set aside; every migration is rehearsed on a restored copy of the live backup on this PC (section 13.4) with before/after row counts and checksums before it is ever released. The live database is only changed when Railway runs `prisma migrate deploy` at start-up of a release that passed the release gate (13.2). I never connect to it.

### 3.5 How today's live data maps to the new model

| Existing table | What it holds today (live) | What happens | Mapping to the new model | Risk |
|---|---|---|---|---|
| `User` | The real Owner `admin@grannis.kitchen` (role ADMIN), the live agent and any other real users; password hashes | Rows untouched. New columns have defaults (`failedLogins` 0, `sessionVersion` 0, `mustChangePassword` false). Existing JWT sessions stay valid (a token without a version counts as version 0). | ADMIN = Owner (via `effectiveRole()`), AGENT = Agent. | Low |
| `StatusRule` | The Owner's current disposition rules (possibly edited) | Untouched. New nullable columns; WRONG_NUMBER and COMPLAINT added only if absent. Old `recontactDays` keeps driving the live agent's behaviour until the "rules switch" (13.6). | Same keys, same labels. | Low |
| `Setting` | Lead target, lead mix, segment thresholds (possibly edited) | Untouched. New settings are read from code defaults when absent (no write needed); a row is created only when someone saves it in the new Settings page. | Same keys stay valid. | Low |
| `AuditLog` | History of admin actions | Untouched; `actorId` becomes nullable; new nullable columns. | Old rows readable in the new audit screen. | Low |
| `Customer` | Real customers (identity = unique `phone`) | Untouched. New columns defaulted or null. `phoneE164` filled where `phone` matches the mobile pattern; others `INVALID`, listed. Cached totals (`totalOrders`, `lifetimeValue`, `lastOrderDate`, ...) keep today's meaning until the ledger switch; new cache fields are written alongside. | Same customer id; identity becomes E.164 (+ the old `phone` stays for display and copy). `assignedAgentId`, `blacklisted`, `callingEligible`, `currentStatusKey`, `nextContactDate` stay and keep driving the live lists until the switches. | Medium (phone conflicts) |
| `Product` | Real catalogue (created from `cust.xlsx`, SKU like `1353-2`, plus any "Agent Added" products from the call form) | Untouched. `code`/`variant` filled when the SKU matches `^\d{3,4}-\d{1,2}$`, otherwise null. | Same ids; later importers add or update by code+variant, never delete. | Low |
| `Order` | (1) Real orders imported once from `cust.xlsx` (`source CSV`, **no invoice number stored**) and any Shopify-synced orders (`source SHOPIFY`); (2) orders the live agent's "Ordered" outcome created (`source SEED`, status DELIVERED, linked from `CallLog.resultingOrderId`). | Untouched. New columns filled as in M4. Call-created orders are flagged `isSynthetic` but stay visible in history and keep counting for the live agent until the pending-sales switch; after it, they are excluded from commission, reorder timing and totals but never deleted. **Legacy adoption:** when etaps rows arrive (full history or reports), a pure function `adoptLegacyOrders` matches a legacy order without invoice to an etaps row by customer E.164 + order date (same day) + total; on a match it fills `invoiceNo` on the existing row (so the etaps row updates it instead of creating a duplicate); an unmatched legacy order is kept and listed for the manager; if both a legacy and an etaps row exist for the same sale, the legacy row gets `supersededById` and is excluded from totals. | Existing id kept. Channel/state backfilled. | **High: duplicate or double-counted orders if adoption is wrong.** Mitigation: adoption runs first in a preview screen showing counts and examples; nothing is applied silently; fully reversible because only new columns are written. |
| `OrderItem` | Items of the above | Untouched. | Best-effort items remain; the order total is authoritative. | Low |
| `CustomerNote` | Agent notes | Untouched. | Shown in the new popup. | Low |
| `CallLog` | The live call history | Untouched. `calledAt` = `createdAt`; `result` inferred and flagged; `source` null for legacy rows. Old rows count towards "recently called" and the no-answer streak exactly as the new rules need. | Same ids; `outcomeKey` stays the disposition. | Medium (inferred `result` is a guess; flagged) |
| `Callback` | Open and completed callbacks | Untouched; new nullable columns. | Same rows. | Low |
| `DailyAssignment` | Today's and past lists | Untouched; new nullable or defaulted columns. | Same rows; the live agent's current list is unchanged by any migration. | Low (index F7) |
| `Campaign`, `CampaignMember` | Campaigns | Untouched. | Same rows. | Low |
| `ShopifyConnection`, `ShopifySyncLog` | Shopify OAuth token and sync history | Untouched; the token is never read, copied or logged by new code. | Same rows. | Low |
| New tables | (none exist) | Created empty. Only `TestPhone` (+923222222222) and `DutySchedule` defaults are inserted, with `ON CONFLICT DO NOTHING`. | | Low |

If the live database still contains leftover sample rows (customers with `source = 'SEED'`), they are not removed. A read-only count is taken from the restored backup copy (T6); you decide whether to mark them `isTest = true` (a reversible update of a NEW column) so they are excluded from lists and reports. **Result of that count (29 Oct 2026, restored real backup):** there are no sample customers; the 127 orders with `source = 'SEED'` are real agent sales (see "The SEED orders are real sales" in section 13 below), so nothing is flagged or marked `isTest`.

### 3.6 Migration safety rules and the migrations that need extra care

**Rules** (checked by an automated test that scans every `migration.sql` and fails the build on a violation; an exception needs a written note in the migration folder and your approval):
1. Allowed: `CREATE TABLE/TYPE/INDEX`, `ALTER TABLE ... ADD COLUMN` (nullable or with a default), `ALTER TYPE ... ADD VALUE`, relaxing `DROP NOT NULL`, `INSERT ... ON CONFLICT DO NOTHING`, and `UPDATE` that writes only to NEW columns.
2. Forbidden: `DROP`, `TRUNCATE`, `DELETE`, `RENAME`, `ALTER COLUMN ... TYPE`, `SET NOT NULL` or `SET DEFAULT` on an existing column, enum recreation, and any `UPDATE` of an existing business column.
3. Prisma sometimes generates destructive SQL (for example for enum changes or renames), so migrations are created with `--create-only`, read, and edited by hand before they are committed.
4. Every new column is nullable or defaulted, so the previous release still runs on the new schema (this is what makes a code rollback possible).
5. Each migration is rehearsed on a restored copy of the live backup (13.4): row counts of every existing table before and after must be identical, and a checksum of key columns (id, phone, total, status, date) must be unchanged.
6. Locks: adding a column with a constant default is instant on current PostgreSQL; creating an index on `Order` or `CallLog` takes a short lock. The size of those tables is checked on the restored copy; releases with migrations happen outside the agent's working hours (evening or Sunday, Karachi time).
7. Railway runs `prisma migrate deploy` when the app starts (`npm run start`), so a failing migration would stop the app from starting. This is why the release gate exists and why the restore rehearsal is mandatory.

**Migrations flagged because they could alter or lose something if written badly (none does, as designed):**
- **F1** M1 `AuditLog.actorId` DROP NOT NULL: no data change; old code still writes an actor.
- **F2** M4 `Order.customerId` DROP NOT NULL: no data change, but after the report upload exists (T8) an order with an invalid phone can have no customer; if the code were rolled back to a release older than T8, pages that read `order.customer` could fail. Rolling back past T8 needs those orders to be re-linked first.
- **F3** M3 unique index on `phoneE164`: collisions are set aside (not merged). The old unique `phone` stays.
- **F4** M4 backfills (`state`, `channel`, `isSynthetic`): they write only new columns; a wrong guess is corrected by a later update of the same new column; nothing existing changes.
- **F5** M6 `result` inference: a guess, flagged by `resultInferred`; used only for the best-time learning and "connected" statistics.
- **F6** M7 Stop list backfill: only adds blocks; never lifts one.
- **F7** M8 conditional unique index: skipped if live data has duplicates.
- **F8** Role enum `ADD VALUE`: cannot be undone; harmless.
- **F9** Not a migration: the **ledger switch** (13.6) changes what the cached customer totals mean (they will exclude call-created, returned and cancelled orders). It is a separate step with a before/after report per customer segment and your approval.
- **No migration in this plan changes or removes an existing value.**

---

## 4. Phone-number rule

**Identity** is the E.164 string `+92XXXXXXXXXX` (column `Customer.phoneE164`, unique). The local form `0XXX-XXXXXXX` (existing `Customer.phone`) stays as the display and copy format and is always derived from E.164 by one function.

**Pure function** `normalizePhone(raw: string): { status, e164?, local?, issue? }` in `src/lib/phone.ts` (replaces `normalizePhone` in `csv-import.ts`, which stays as a thin wrapper until callers move).

Accepted (all become `+923XXXXXXXXX`, 10 digits after +92, first digit 3):
- `0301-1234567`, `03011234567`, `0301 1234567`
- `+92 301 1234567`, `92301...`, `0092301...`
- Excel damage: stored as number with the leading 0 lost (`3011234567`, 10 digits starting 3): accepted and flagged `REPAIRED_LEADING_ZERO` so the manager can see it (Q5 asks if you want these rejected instead).
Rejected (`INVALID`, never guessed, with a reason code): empty; letters; scientific notation (`3.01E+09`); too short; too long; landline-looking numbers (area code, not starting 03); more than one number in a cell (`0301..., 0302...`); numbers that are all the same digit.
Test number list: `TestPhone` table plus a rule on the name field (exact word "test", case-insensitive). The reference test number `+923222222222` is seeded.

**Where it is applied:** report upload, ownership upload, CSV customer import, customer edit (`updateCustomerDetails`), Shopify sync and webhook, phone quick-search, call-log import.

**Invalid numbers:** an order with an invalid phone is stored in the ledger (`customerId = null`, `phoneRaw`, `phoneIssue`) and listed on the manager "Fix phone numbers" screen. The manager enters the correct number; the order links to the customer and totals refresh. A customer record is never created from a bad number. Wrong Number from a call marks `phoneStatus = INVALID`, adds a Stop list entry (WRONG_NUMBER), and the manager can correct the number, which keeps the old number in the audit log and clears the entry with a note.

**Existing customers:** migration M3 backfills; the pre-check reports duplicates (two rows with the same E.164) in `phone_conflicts`. Duplicates are merged by the manager, never automatically. Seed data uses `0300`-`0345` prefixes so all sample rows convert cleanly.

**Tests:** about 40 table-driven cases (every format above, edge lengths, `+92` with spaces and dashes, Unicode digits, empty, null, random text, double numbers).

---

## 5. Order ledger and report upload

All logic lives in `src/lib/etaps/` as small pure functions. The upload action only reads the file, calls the functions, then writes in one transaction.

### 5.1 Parsing
- Accept `.xlsx` and `.csv`. Exactly one sheet; header in row 1; no merged cells; at most N rows (setting, default 50 000) and at most M MB (default 10 MB).
- **Library choice:** the app needs a spreadsheet reader in production code (today `xlsx@0.18.5` is only a dev dependency used by `prisma/import-real-data.ts`). `xlsx@0.18.5` from npm has known vulnerabilities (prototype pollution and ReDoS; fixed only in versions SheetJS publishes outside npm). Options: (a) `exceljs`, (b) `read-excel-file`, (c) SheetJS 0.20.x from its own CDN tarball, (d) ask etaps/you to export CSV and use the existing `csv-parse`. I recommend (d) if etaps can export CSV, otherwise (a). Q7.

### 5.2 Column mapping layer (so a different export needs only a mapping change)
`src/lib/etaps/mapping.ts` defines a `ReportMapping` object, stored as a `Setting` (`ETAPS_REPORT_MAPPING_DAILY` and `..._WEEKLY`) with a default in code. The Owner/Manager can edit it in Settings; every change is audited and versioned (`mappingVersion` is saved on each upload).
```
field        headers accepted (aliases, case/space/punctuation-insensitive)   tier        type
invoiceNo    ["#Invoice", "Invoice", "Invoice No"]                            REQUIRED    string
orderDate    ["Date", "Created At"]                                           REQUIRED    datetime
phone        ["Contact Number", "Contact"]                                    REQUIRED    string
total        ["Total amount", "Final Total"]                                  REQUIRED    money
status       ["Order Status", "Status"]                                       REQUIRED    string
orderSource  ["Order Source"]                                                 REQUIRED    string
products     ["Products", "Product Name"]                                     REQUIRED    string
createdBy    ["Created By"]                                                   IMPORTANT   string
shippedAt    ["Order Shipped At"]                                             IMPORTANT   datetime
deliveredAt  ["Delivery Date"]                                                IMPORTANT   datetime
statusAt     ["Status Updated At"]                                            IMPORTANT   datetime
deliveryCharges, paymentMethod, customerName, city, address, cancelReason, courier   OPTIONAL
dateFormat: "MM/DD/YYYY HH:mm"   timezone: "Asia/Karachi"   stampSource: "filename" | "cell" | "upload time"
```
The default aliases above come from the requirements text and the older `cust.xlsx`; they are placeholders until I see `CRM_Report_Templates.xlsx` and the SAMPLE files.
Header rules: every REQUIRED field must resolve to exactly one header; two matching headers is an error; a missing IMPORTANT field rejects the file (Created By is confirmed to be present; Q to change this to a warning); OPTIONAL fields missing are fine; extra columns are ignored but listed.

### 5.3 Date validation
- Strict `MM/DD/YYYY HH:mm` (also accepts real Excel date cells). Rows with unparseable dates are rejected with row number.
- Ambiguity guard: if any date in the file has a first part above 12, the file is judged to be DD/MM and the whole file is rejected, not guessed.
- Parsed as Asia/Karachi local time and stored as UTC. Karachi has had no daylight saving since 2009, but the code uses a time-zone library or `Intl` with `Asia/Karachi` rather than a fixed +5, so a future change is one update.

### 5.4 Window checks (reject a wrong-day file)
- **Daily:** expected day = Karachi date of the file stamp minus 1 day (stamp 10/17/2026 00:30 -> expected 10/16/2026). All order dates must fall on that Karachi calendar day. Wrong day -> REJECTED. Mixed days -> REJECTED. Missing days since the last accepted daily file -> a warning listing the dates (they are not blocked, the manager decides). Empty file for a day -> needs a tick "this day really had no orders". A manager may force a wrong-day file only by typing the date and a reason; stored on `ReportUpload.forcedById/forcedNote`, audit-logged.
- **Weekly:** produced Monday just after midnight, covering the last 30 days up to Sunday. Expected window = (Sunday - 29 days) 00:00 to Sunday 23:59 Karachi. Any order after the window end -> REJECTED. If the earliest order date is more than a few days after the window start, warn "gap at the start". Orders in the CRM ledger inside the window but absent from the file are listed as a warning (not deleted).
- Same file uploaded twice (same `sha256`) -> "already loaded", no changes.
- Where the stamp comes from (filename, a header cell, or upload time) is a mapping setting (Q3).

### 5.5 Idempotent upsert by invoice
1. Normalise phone, drop test rows, classify (replacement, channel, state).
2. Load existing orders for all invoice numbers in the file in one query (`WHERE invoiceNo IN ...`).
3. `planUpsert(existing, incoming)` (pure) returns `create[]`, `update[]` (with a field diff), `unchanged[]`, `conflicts[]` (e.g. same invoice, different customer phone).
4. Apply in one transaction in batches (`createMany`, grouped updates) and recompute aggregates once per touched customer. (The current CSV importer does two queries per row and no transaction; this replaces that pattern.)
5. Duplicate invoices inside one file: identical -> counted once; different -> both rows flagged, the one with the later `statusAt` wins, issue recorded.
6. **Order of arrival does not matter:** a status from a file only replaces the stored status if its `statusAt` is the same or newer; if the file has no `statusAt`, the file stamp is used. Tie -> weekly beats daily.
7. Replacement rule: `isReplacement = total <= REPLACEMENT_LIMIT` (setting, default 250). If the Owner changes the setting, a recompute job re-flags existing orders.
8. Test rule: phone in `TestPhone` or name word "test" -> `isTest = true`, kept for audit, excluded from every total and list, counted in the upload summary.

### 5.6 24-hour merge
`groupPurchases(orders, hours = 24)` (pure): per customer, sort by `orderDate`; a new group starts when an order is more than 24 hours after the FIRST order of the current group. Revenue and commission use all orders; **reorder timing** uses the last order's date in the group and the group's weakest status. Replacements are never part of a group. (Anchor choice is Q4.)

### 5.7 Created By -> channel
`classifyOrder({ invoiceNo, orderSourceRaw, createdBy, etapsUserMap, pendingSaleMatch })` (pure):
1. Website: Order Source says Shopify/Website, or invoice matches the configurable website pattern (default `^#?12\d{4,}$`) -> `WEBSITE`.
2. Else `createdBy` found in `EtapsUser`: CALL_AGENT -> `CALL`, CSR -> `CSR`, WHATSAPP_OPERATOR -> `WHATSAPP`, OTHER -> `CSR`, IGNORED -> held.
3. Username not in the table -> row added to `EtapsUser` as unassigned (shown on the manager screen with a count), order channel `UNKNOWN`, `heldReason = "unknown source"`; excluded from call/commission/WhatsApp credit totals until mapped; when the manager maps it, all held orders are re-classified automatically (job `reclassifyOrders(username)`).
4. Fallback for orders still `UNKNOWN`: matches an agent's pending sale (see 6) -> `CALL`; otherwise `CSR`/`WHATSAPP` as the requirement says. (The requirement is ambiguous for "otherwise CSR/WHATSAPP", Q6.)

### 5.8 Status handling
`OrderStatusMap(rawValue -> state)`. States: OPEN (created/confirmed/packed/in progress), SHIPPED, DELIVERED, RETURNED, CANCELLED, UNMAPPED. An unmapped word keeps the raw text, sets `UNMAPPED`, shows a banner "N orders with unknown status words" on the upload result, and is excluded from "final" decisions until the manager maps the word. Countable order = not test, not replacement, not synthetic, state not CANCELLED/RETURNED. `recomputeCustomerAggregates` is rewritten around this; it also writes `lastOrderAnyDate`, `lastOrderState`, `hasOpenOrder` for the eligibility rules.
Reorder-timing readiness (pure `isOrderFinal`): DELIVERED/RETURNED/CANCELLED are final; otherwise final only after the 17-day buffer (setting). Orders unresolved for 14 days (setting) go to the manager "check this" list.

### 5.9 Tests (fixtures built from the template headers, then real samples)
Header aliases and duplicates; missing required/important columns; DD/MM detection; wrong-day, mixed-day, empty-day; weekly window edges (Sunday boundary, 30 vs 31 days); duplicate invoice rows; idempotent re-upload; reversed arrival order (weekly before daily); status never goes backwards; replacement at 250 vs 251; test phone and test name; invalid phone kept in ledger; unknown username held then reclassified; 24-hour grouping edge cases (23:59 vs 24:01, three orders); status mapping unmapped word; large file performance (5 000 rows in a single transaction).

### 5.10 T6 design changes and findings from the real files (added with T6a)
The real etaps files and CRM_Report_Templates.xlsx were inspected for structure only (kept in the git-ignored `samples/`; no customer data is printed or committed).
- **Files are .xlsx**, not CSV (Q7 resolved for the format); the date format is **`MM/DD/YYYY HH:mm`** (month first; proven from the real files, which contain many second numbers above 12 and no first number above 12), and an empty date cell contains a single `-`. T7's parser must refuse a file with any date it cannot read in exactly this format, instead of guessing. Header names used by the parser (T7) are the real ones, for example `#Invoice`, `Contact Number`, `Created By`, `Order Source`, `Order Type`, `Order Status`, `Total amount`, `Date`.
- **Website orders** are created by the username `Shopify` with invoices like `#124500`; call and CSR orders use invoices like `2026/11444` and usernames like `CSR 1` and `Agent 1`. So `EtapsRole` has a `WEBSITE` value (seeded for `Shopify`), and the website invoice pattern setting is only a fallback for a blank or new username.
- **Replacement** has three signals, any one is enough: total at or below the limit (setting, 250), Order Type `Replacement`, Order Source `Replacement`.
- **Status words** seeded: Received and On Hold = open, Shipped, Delivered, Returned, Cancelled; any other word is UNMAPPED and raises the unresolved-order alert, never guessed.
- **Reorder readiness**: requirements sections 3 and 4 word it differently (final status OR 17 days, versus final AND about 17 days). The Owner decided: the default is AND (the last order has a final status AND is at least 17 days old, counted from the real delivery date when there is one); the function still takes the mode as a parameter.
- **Pure functions (T6a, no database change)**: `src/lib/ledger/order-state.ts`, `classify-order.ts`, `purchase-groups.ts` (24 hours counted from the FIRST order of a group), `aggregates.ts` (countable orders; the old `customer-aggregates.ts` stays in use until the ledger switch).
- **Migrations (T6b)** are split in two and are additive only (no DROP, DELETE, UPDATE, RENAME or type change): M4 creates the new enums and tables (ReportUpload, ReportRowIssue, EtapsUser, OrderStatusMap, TestPhone, HeldOrderRow) with seed rows using `INSERT ... ON CONFLICT DO NOTHING`; M5 adds nullable or defaulted columns to `Order` and the `ETAPS` value to the `DataSource` enum. Existing orders are not backfilled in a migration; a separate, reviewed backfill script is a prerequisite for turning the ledger switch on.
- **T7 note, username matching ignores case (Owner request):** the real files say `Shopify` and the seed row is `shopify`. Matching uses `normaliseUsername` (trim, collapse spaces, lower-case) on both sides, `EtapsUser.username` is always stored lower-case with the original spelling in `displayName`, and the unmapped-username list treats `Shopify`, `SHOPIFY` and `shopify` as the same user (one row, never a duplicate). T7 tests cover this.
- **T7a decisions (Owner, 21 Oct):** `src/lib/etaps/` holds the pure reader and checks. (1) The spreadsheet library is `exceljs` (xlsx only; CSV is not accepted for now). (2) The window is always checked against the order dates INSIDE the file. A daily file is expected to cover the Karachi day before the upload day; the uploader may pick another day, and the chosen day is shown on screen; the date in the file name is only a warning, never a reason to accept or refuse. A weekly file is the 30 days ending on the last Sunday before the upload (or a day the uploader picks). (3) The "status" file is the WEEKLY report; "Yesterday Etaps Report" and `etaps_daily` are DAILY. Only DAILY and WEEKLY exist.
- **T7a findings from the real headers:** the template's "Must have" columns (#Invoice, Date, Contact Number, Total amount, Order Status, Order Source, Products) refuse the file when missing; the "Very important" columns (Created By, Order Type, Order Shipped At, and for weekly Delivery Date and Status Updated At) only give a warning that says what becomes less accurate, because the real `etaps_daily` sample has no Order Type column. This replaces the earlier plan line "a missing IMPORTANT field rejects the file". The real "Yesterday Etaps Report" sample has no Order Status and no Created By column, so it is refused until etaps adds them; its Delivery Date column is all "-".
- **T7b decisions (Owner, 21 Oct):** `src/lib/etaps/build-order.ts`, `plan-upsert.ts`, `adopt-legacy.ts`, `summarise.ts` (pure). (1) **Test rows** (a test phone, or the whole word "test", case-insensitive, never a substring, in the customer name) create no order and no customer; they are counted in the upload summary and logged as resolved. (2) **Old "Ordered"-outcome orders** (source SEED, or flagged synthetic) are only ever superseded by the etaps order, never adopted; an unmatched, ambiguous or inexact one is listed for the manager to confirm in the preview, never silently dropped or double-counted. **Exact matching rule:** a legacy order (no invoice number) and an etaps row match only if the customer's E.164 phone is the same, the Karachi calendar day of the order date is the same, the total is the same to the paisa (no tolerance), and the etaps row is not a replacement; and the match is one-to-one (one candidate each way), otherwise it is AMBIGUOUS and only listed. An imported legacy order (CSV or Shopify) that matches adopts the invoice number; if that invoice already exists as an etaps order it is superseded instead. "Near misses" (same customer and day with another total, or the same total a day apart) are shown next to an unmatched order but never applied. (3) **A changed total on an existing invoice** updates the stored total, is flagged in the summary, and the old and new total are kept in the upload log. **Status rule:** a status moves forward on its own (Received, then Shipped, then a final status); it changes otherwise only when the file's own Status Updated At is newer than the stored one, and on a tie the weekly report wins. So an old daily file cannot undo Delivered, and Delivered to Returned with a newer Status Updated At is applied.
- **T8a decisions and measurements (Owner, 24 Oct):** (1) **Two steps, nothing saved before the manager confirms:** `POST /api/etaps/preview` checks a file and returns the plan (counts, new usernames, unknown status words, changed totals with old and new value, ambiguous and unmatched legacy orders, how many customers' cached totals will change and the biggest changes); `POST /api/etaps/upload` runs the same check again, refuses with 409 if the plan differs from the previewed one (`planHash`), and saves in ONE transaction (timeout 180 s). The same SHA-256 twice changes nothing. Route handlers, not server actions. (2) **Gates, in this order:** same-origin request, signed-in user with `reports.upload` (Owner, Manager), `LEDGER_MODE` ON (otherwise 404, so with the switch OFF nothing new happens), size before reading the body. A wrong-day file is forced only by the Owner (`reports.forceWindow`) by typing the expected day and a reason of at least 10 characters (stored on the upload and audit-logged); a file without Created By needs the explicit tick, stored on the upload and audit-logged. (3) **Memory and speed (measured on invented files):** the whole-workbook reader needed 660 to 836 MB at 50,000 rows and crashed under a 256 MB heap, so `read-grid.ts` now streams the file row by row, stops at the row cap, checks the zip's declared and real unpacked sizes, finds merged cells itself (the streaming reader ignores them) and puts the zip parts in the order the streaming reader needs (otherwise it crashes or writes a temp file). Inserts and updates are one SQL statement per 1,000 rows (Prisma `createMany` took 23 s and far more memory for 20,000 orders); the checks yield to the server every 1,000 rows. Apply of 20,000 invented orders: 14 s, peak 333 MB total process memory under a 256 MB heap limit (bare test process 119 MB), other writes during the apply took a median 4 ms and at most 100 ms, the server paused at most 0.4 s at a time; 10,000 orders: 8 s, 299 MB; 5,000 orders: 4 s, 261 MB. Caps: `UPLOAD_MAX_MB` 5 (range 1 to 10), `UPLOAD_MAX_ROWS` default **10,000** (range 100 to 20,000; the Owner raises it in Settings once the Railway memory is confirmed to be 1 GB or more; until then 20,000 rows leave too little room on a 512 MB container). (4) **Retention:** the stored copy of a file is removed after `UPLOAD_RAW_RETENTION_DAYS` (default 90) by a cleanup that runs after every successful upload and from a button; summary, issues, held rows and orders stay. (5) **Customer totals** use the ledger definition when `LEDGER_MODE` is ON, both after an upload and in `recomputeCustomerAggregates` (so the two never overwrite each other); orders of the older "Ordered" call outcome (source SEED) and superseded orders are left out, and old orders use their delivery text as their state. With the switch OFF the old code path runs unchanged.
- **T8a-3 (the screens):** `/admin/uploads` (form, check result, confirm, history, "remove stored files" button) and `/admin/uploads/[id]` (the saved record), Owner and Manager (`reports.upload`, `reports.history`), shown only while `LEDGER_MODE` is ON (a 404 page and no menu link otherwise). The check result lists the counts, notes, new usernames, unknown status words, changed totals (old and new), held rows, older orders to adopt, supersede or confirm (ambiguous and unmatched, with who, when and how much), the number of customers whose saved totals change with the biggest changes, and the Created By confirmation tick. The Owner-only override asks for the typed day and a written reason. The shared page header now wraps on narrow screens (it made every admin page scroll sideways on a phone). Held rows are listed but cannot be resolved yet: the username mapping screen, status-word screen, re-classifying held rows and the invalid-phone fix are T8b.
- **T8b (held rows, names, status words, late reports; no migration):** `/admin/uploads/held` (Owner and Manager, only while `LEDGER_MODE` is ON) lists (1) "Created By" names with no role: saving a role (website, call agent, CSR, WhatsApp operator, other, ignored) checks that name's held orders again straight away (`resolveHeldRows`: same rules and the same bulk SQL as an upload, one transaction, an invoice already in the CRM is never created twice, orders already saved keep their channel); (2) status words the CRM does not know: saving a meaning updates the orders waiting on that word and recalculates their customers' totals; (3) held rows with an invalid phone: a corrected number must pass the phone rule, then the order is created, or the row is closed with a written reason; (4) rows whose phone clashes with another customer (close with a reason). Every action checks its permission (`etapsUsers.map`, `mappings.manage`, `customers.fixPhones`) and the switch on the server and writes an audit row (before and after). Who resolved a row and how is in the audit log (no new column). The uploads page now says whether the daily and weekly reports are on time, due or late (alert time = `LATE_REPORT_ALERT_TIME`, default 07:00) and which days are missing. Still open for the Owner's later tasks: linking an etaps name to a CRM person (needed for commission, T15) and re-classifying orders that were already saved when a name's role changes.
- **T9 (disposition rules and the Stop list; Owner decisions 25 Oct):** all of it sits behind `RULES_MODE` (OFF by default; with it OFF the call screen and the daily lists behave exactly as before). **Migration M7 is structure only (no INSERT):** new columns on `StatusRule`, `CallLog` and `Customer`, the enums, and `StopListEntry` with a nullable `activeKey` ("customerId:REASON" while active, NULL once cleared) under a normal unique index (no partial index). The two new outcomes (Wrong Number, Complaint) and one Stop list entry per already-blacklisted customer are added by the one-time audited action that runs when the Owner turns `RULES_MODE` ON from the Disposition rules screen (preview of the counts first; safe to run twice; it only adds, nobody is unblocked). The Business settings screen refuses to turn the switch ON (OFF is allowed). `src/lib/rules/` holds the pure rules: working days are Monday to Saturday 09:00 to 18:00 Karachi with no holidays until the duty calendar screen (T13); "different time window" uses 90-minute windows (`CALL_WINDOW_MINUTES`); only a connected call resets "3 no-answers in a row" (Busy neither adds nor resets). With the rules ON, `recordCallOutcome` applies them (pause, retry, callback only for Follow Up, Stop list entry for the three fixed outcomes, reason / note / callback required), keeps the old columns (`blacklisted`, `callingEligible`, `nextContactDate`) in step so the existing engine honours pauses and the Stop list, and leaves "Ordered" as it was until pending sales (T10). Screens: `/admin/disposition-rules` (Owner and Manager: edit a rule, apply the agreed defaults after a before/after preview, Owner turns the rules on) and `/admin/stop-list` (Owner and Manager, only while ON: filter, search, add with a note, clear with a note, correct a wrong number, CSV download protected against formula injection; every download audit-logged). The two wipe scripts (`import-real-data.ts`, `seed-dummy-data.ts`) now stop with a plain message before deleting anything if a customer has Stop list history; the database also refuses (foreign key). No app code deletes customers.
- **T11 (who may be contacted; Owner decisions 28 Oct):** `src/lib/eligibility/` holds `evaluateEligibility` (pure; one answer per channel, every reason with a plain sentence and the day it ends, a follow-up group for a cancelled or returned last order), `isDueForReorder` (timing only) and the loader; the explanation page is `/admin/eligibility` (Owner and Manager; agents later through the phone search in T14). It is NOT wired into the daily lists yet (the existing engine runs until the lists switch, T13); the WhatsApp list (T17) and the call workspace (T14) will call the same function. No migration. Rules that were decided: "within N days" means fewer than N whole Karachi days (13 days blocks, 14 does not); "recently called" counts only calls that CONNECTED (unanswered and busy follow their retry rules); a replacement in progress blocks, a delivered replacement is not a sale and never resets reorder timing; a customer blacklisted in the old list with no Stop list entry is still blocked; a customer in an agent's list today is not messaged and one in today's WhatsApp list is not called. Reorder timing: a purchase is settled when final AND 17 days old (from delivery); with two or more purchases the customer's own average gap applies, with one purchase the new setting `FIRST_REORDER_DAYS` (default 30 days after delivery) applies, and the Business settings screen shows the store-wide median gap between orders of repeat customers next to it. Inputs that arrive later (pending sales T10, ownership T12, control group and WhatsApp list T17) are in the input type and empty until then.
- **Held rows** (unknown source) live in their own `HeldOrderRow` table, so nothing is written to the `Order` table until the manager resolves the username.

---

## 6. Pending-sale lifecycle and matching

**Create:** disposition ORDERED (rule `createsPendingSale`). Fields: expected punch date (default today in Karachi, max `PENDING_SALE_MAX_DAYS_AHEAD` = 7 days; no past dates), optional estimated value / item prefill, optional "next pack needed on". Linked 1:1 to the `CallLog`. The agent then sees the reminder "Punch this order in etaps". No `Order` is created.
**While PENDING:** customer is not eligible for any call or WhatsApp (section 7). The agent progress bar counts it as "claimed".
**Matching** (`matchPendingSales(pendingSales, orders, settings)`, pure, runs after every report upload and nightly): an order matches a sale when
- same customer (E.164), order not test, not replacement, not synthetic, not CANCELLED at match time;
- `orderDate` is on or after the Karachi start of the call day and on or before `expectedPunchDate + grace` (grace = `PENDING_SALE_GRACE_DAYS`, default 2);
- channel is not WEBSITE (a website order in the window is shown to the manager as "possible website order", not confirmed, since ads may already have claimed it; Q6);
- one order confirms one sale; oldest sale first; one sale matches one order.
Result: `CONFIRMED`, `matchedOrderId`, credit to the sale's agent. Commission is not computed here; it is read later from the matched order's state (delivered = earned).
**Future punch dates:** a sale is not expired before `expiresAfter`. An order dated before the call (the agent punched first, logged second on the same day) still matches because the window starts at the beginning of the call day.
**Expiry:** nightly job sets `EXPIRED` when `today(Karachi) > expiresAfter`. The customer returns to normal rules. If a matching order arrives later (for example found in the weekly report), `EXPIRED -> CONFIRMED` is allowed when the order date is inside the window.
**Undo:** within 2 minutes (setting) the agent can undo; the sale becomes `CANCELLED` and the call log is voided.
**Manager lists:** (1) unconfirmed and expired sales per agent; (2) orders classified CALL with no matching sale; (3) possible website orders inside a pending window.
**Tests:** match on same day, future date, grace boundary (day 2 vs day 3), order before the call, two sales and one order, one sale and two orders, cancelled order, website order, replacement order, expired then late match, undo, timezone boundary at 23:50 and 00:10 Karachi.

---

## 7. Eligibility function

`evaluateEligibility(input, config, now): EligibilityResult` in `src/lib/eligibility.ts`. No database access; a separate loader `loadEligibilityInput(customerIds)` gathers the data. Used by list generation, the call popup safety re-check, the WhatsApp list, and the "why excluded" page.

**Input (per customer):** `phoneStatus`, `isTest`, `controlGroup`; active Stop list reasons; pending sales (status, dates); order summary (latest order date in any channel and any status, any open order, last countable order date, last order state, group-adjusted last date); last call (`calledAt`, `result`, voided or not), `noAnswerStreak`; `callPausedUntil`, `whatsappPausedUntil` and the reason key; website wait end; ownership (agent, clock, whether the owner is on duty); where the customer already is today (agent list agent id, WhatsApp list); `channel` being asked about (CALL or WHATSAPP).
**Config (settings):** recent order days (14), recently called days (3), replacement limit, owner protection days, final-status buffer (17).

**Rules, in order, each producing a coded reason (all reasons are collected, not just the first):**
1. `INVALID_PHONE`, `TEST_PHONE`.
2. `STOP_LIST` (one reason per active entry, with reason text).
3. `PENDING_SALE` (a PENDING sale exists). **Transitional rule `LEGACY_CALL_SALE`** (until pending sales are switched on, T10): a non-voided call with outcome ORDERED, or a call-created order (`isSynthetic`), within `RECENT_ORDER_DAYS` also blocks both channels, so the live agent's fresh conversions are never messaged (section 12, bridge 1).
4. `RECENT_ORDER` (any channel, any status except cancelled/returned: last order within N days) and `ORDER_IN_PROGRESS` (open order exists).
5. `RECENTLY_CALLED` (a non-voided call within N days; for the owner-agent's own callback this rule does not apply).
6. `WEBSITE_WAIT` (disposition Order from Website, 5 working days) and other `PAUSED` reasons (Not Interested 60, Already Using 20, No Answer streak 7, Details on WhatsApp 3 for WhatsApp only), each with the date they end and which channel(s) they block.
7. `LAST_ORDER_CANCELLED_OR_RETURNED`: not an exclusion from the CRM, but the customer is routed to the separate follow-up group (`group = "RETURN_FOLLOWUP"`), not the normal lists.
8. Channel exclusivity: `IN_AGENT_LIST_TODAY` blocks WhatsApp; `IN_WHATSAPP_LIST_TODAY` blocks calls; on Sundays there is no agent list so only the other protections apply.
9. WhatsApp only: `CONTROL_GROUP`, `OWNER_PROTECTION` (owner still has time to call), `NOT_DUE`.
**Output:** `{ eligible, channel, group, reasons: [{ code, label, detail, until? }] , explain: string[] }` where `explain` is a plain sentence per reason ("Pending sale from Ali on 15 Oct, expected to be punched on 16 Oct; ends 18 Oct"). "Due" (timing: reorder cycle, 17-day final buffer) is a separate pure function `isDueForReorder` so hard rules and timing can be tested and explained separately.
**Explain page:** manager enters a phone number -> sees every reason, the data behind it, and the history. The call popup calls the same function when it opens a customer.
**Test cases (about 50), including:** each rule alone; each rule just inside/outside its boundary (13/14/15 days; 2.9/3.1 days); two rules at once (both reasons shown); Stop list entry cleared; Complaint blocks both channels; Details on WhatsApp blocks WhatsApp but not calls (and vice versa per rule config); No Answer 3 times then pause; callback due on a day off; Sunday with no agent list; owner agent on leave; control group; cancelled last order -> follow-up group not normal list; invalid and test phones; voided call ignored; pending sale expired; changing a setting changes the result; result identical when run twice; never both channels for the same day.

---

## 8. Roles and permissions

### 8.1 Mechanism
- `src/lib/permissions.ts`: a typed map `PERMISSIONS: Record<Permission, Role[]>`, for example `stoplist.view: [OWNER, MANAGER]`.
- `src/lib/dal.ts`: replace `requireRole(...)` with `requirePermission(p)`; keep `requireRole` as a thin wrapper while migrating. `requireSession` loads the user from the database on every request (wrapped in React `cache()` so it is one query per request) and rejects if the user is deactivated, locked, or `sessionVersion` changed. This closes the "role frozen in the token" problem.
- Row-level scoping helpers: `scopeCustomersFor(session)` (agent -> only customers with an active ownership by them or in their list/callbacks), used by every customer query. The phone quick-search returns a minimal card for non-listed customers (name, last order date, eligibility result) and lets the agent log a call; full history stays hidden unless in the agent's scope (Q8).
- Every Server Action starts with `await requirePermission(...)`. The Next.js guide says Server Functions are reachable by direct POST, so hiding buttons is not security. A small test fails the build if an exported action in `src/lib/actions/*` has no permission call (static check by reading the file text).
- `src/proxy.ts` keeps only optimistic redirects (role -> home page), now with four homes: OWNER and MANAGER -> `/admin`, AGENT -> `/agent`, WHATSAPP_OPERATOR -> `/whatsapp`. Owner-only pages live under `/admin/owner/...` and call `requirePermission` in the layout and again in each page and action.
- Existing `ADMIN` users are mapped to `OWNER` **in code**, not in the database: a single function `effectiveRole(role)` returns `OWNER` for `ADMIN`, and every permission check, the proxy redirect and the UI use it. The user rows are not changed, so `admin@grannis.kitchen` keeps the same role value, the same password hash and any open session, and a code rollback still works. Existing `AGENT` users stay `AGENT`. No demo users are created, and no user is deleted. New Manager and WhatsApp operator accounts are created by the Owner in the UI.

### 8.2 Matrix (O = Owner, M = Manager, A = Agent, W = WhatsApp operator, own = only their own rows)
| Area / action | O | M | A | W |
|---|---|---|---|---|
| Sign in, change own password | yes | yes | yes | yes |
| Reset another user's password / create users / change roles | yes | agents and operators only | no | no |
| Deactivate user | yes | agents and operators | no | no |
| Upload daily/weekly reports | yes | yes | no | no |
| View upload history and warnings | yes | yes | no | no |
| Map etaps usernames -> people and roles | yes | yes | no | no |
| Manage test-phone list, status-word map, report column mapping | yes | yes | no | no |
| View/search all customers | yes | yes | own scope only | name+phone card for today's WhatsApp file only |
| Edit customer name/phone/address | yes | yes | own customers, audited | no |
| Fix invalid phones / merge duplicates | yes | yes | no | no |
| Bulk-upload an agent's regular customers | yes | yes | no | no |
| Assign / reassign / release / extend ownership | yes | yes | no | no |
| Run or regenerate daily lists | yes | yes | no | generate own WhatsApp file for today |
| See own list, open popup, record disposition, undo, draft | yes (view only) | view | own | no |
| Phone quick-search and log call for anyone | yes | yes | yes (minimal card) | no |
| Add customer to Stop list | yes | yes | yes, via disposition only | yes, WhatsApp STOP reply only |
| View Stop list, clear entry (with note) | yes | yes | no | no |
| Download Stop list (audited) | yes | yes | no | no |
| Eligibility "why excluded" page | yes | yes | own customers' reason text only | no |
| Pending sales: own | yes | all | own | no |
| Unconfirmed/expired list, call orders without sale | yes | yes | no | no |
| Commission report and return rates | yes | yes | own numbers | no |
| Disposition rules, replacement limit, windows, list time | yes | yes | no | no |
| Duty hours, days off, holidays (agents and operator) | yes | yes | view own | view own |
| Gross margin, agent cost, overtime rate, cost-benefit view | yes | NO | no | no |
| Capacity card (counts, days late, PKR value of unserved) | yes | yes | no | no |
| HR evidence report (no salary/margin) | yes | yes | no | no |
| Owner version of the capacity report (with costs) | yes | no | no | no |
| WhatsApp dashboard, daily file, mark batch sent | yes | yes | no | yes |
| View audit log | yes | yes (no owner-only entries) | no | no |
| Campaigns (existing) | yes | yes | no | no |
| Shopify connect/sync, email intake switch | yes | no | no | no |
| Export customer data | yes | yes | no (requirement: no export) | no |

Migration of users: `ADMIN` -> `OWNER` (one account today, `admin@grannis.kitchen` in seed); the Owner then creates the Manager and WhatsApp operator accounts in the UI. If you want the existing admin to be a Manager and a separate Owner account, say so (Q1).

---

## 9. Settings model and audit-log additions

### 9.1 Registry
`src/lib/settings/registry.ts`: one list of definitions `{ key, label, section, type, default, min, max, unit, ownerOnly, appliesTo }`. `getSetting(key)` returns the stored value or the default; `setSetting` validates type and range (rejects NaN), writes the `Setting` row (existing table, JSON value), and writes an audit entry with old and new. The registry is the only place defaults exist (ground rule 8), seeds read from it. The Settings UI is generated from the registry grouped by section.

| Key (default) | Section |
|---|---|
| `REPLACEMENT_LIMIT` (250) | Orders |
| `RECENT_ORDER_DAYS` (14), `RECENTLY_CALLED_DAYS` (3), `FINAL_STATUS_BUFFER_DAYS` (17), `UNRESOLVED_ORDER_ALERT_DAYS` (14), `PURCHASE_MERGE_HOURS` (24) | Contact rules |
| `PENDING_SALE_MAX_DAYS_AHEAD` (7), `PENDING_SALE_GRACE_DAYS` (2), `UNDO_WINDOW_SECONDS` (120) | Sales |
| `OWNERSHIP_WINDOW_DAYS` (60), `OWNERSHIP_WARNING_DAY` (45), `OWNERSHIP_RELOCK_DAYS` (30) | Ownership |
| `DAILY_LEAD_GUESS` (130; today `DAILY_LEAD_TARGET_PER_AGENT`), `AGENT_DAILY_TARGET_PKR` (100000) | Targets |
| `LIST_GENERATION_TIME` ("07:00"), `LATE_REPORT_ALERT_TIME` ("07:00"), `BUSINESS_TIMEZONE` ("Asia/Karachi", fixed, shown read-only) | Timing |
| `CALL_WINDOW_MINUTES` (90), `BEST_TIME_MIN_CALLS` (4), `EXPLORATION_SHARE` (0.20) | Learning (7D) |
| `CAPACITY_BALANCED_MAX_GAP_PCT`, `CAPACITY_LARGE_GAP_WEEKS` (4), `NEW_AGENT_RAMP_WEEKS` | Capacity thresholds |
| `UPLOAD_MAX_MB` (10), `UPLOAD_MAX_ROWS` (50000), `REPORT_MAPPING_*`, `WEBSITE_INVOICE_PATTERN` | Reports |
| `EMAIL_INTAKE_ENABLED` (false), secret key (stored hashed, never displayed after creation) | Reports |
| `WA_BULK_COLUMN_LAYOUT` | WhatsApp |
| **Owner-only:** `GROSS_MARGIN_PCT`, `OVERTIME_RATE`, per-agent monthly cost in `AgentCost` | Costs |
| Disposition rules (per disposition) | `StatusRule` table, UI page "Disposition rules" |
| Duty schedules, closures, per-person overrides | `DutySchedule`, `CalendarClosure` |
| Area keyword list | `AreaKeyword` table (step 8) |

Existing settings kept and moved into the registry: `DAILY_LEAD_TARGET_PER_AGENT`, `DAILY_LEAD_MIX_DEFAULTS` (to be replaced by the value-based list later), `SEGMENT_THRESHOLDS` (now validated).
Owner-only enforcement: owner-only keys are never returned by `getSettingsForRole(MANAGER)`; setting pages are guarded by permission; `AgentCost` is only imported by files under `src/lib/owner/`, and a lint rule (or a test grepping imports) fails if any other path imports it.

### 9.2 Audit-log additions (`writeAudit({ actor, action, targetType, targetId, before, after, note })` helper, used everywhere)
New action names: `LOGIN_FAILED`, `LOGIN_LOCKED`, `PASSWORD_CHANGED`, `PASSWORD_RESET`, `USER_CREATED/ROLE_CHANGED/DEACTIVATED`, `REPORT_UPLOADED/REJECTED/FORCED`, `ETAPS_USER_MAPPED`, `ORDER_RECLASSIFIED`, `REPORT_MAPPING_CHANGED`, `STATUS_WORD_MAPPED`, `PHONE_CORRECTED`, `CUSTOMER_MERGED`, `STOP_ADDED/STOP_CLEARED/STOP_DOWNLOADED`, `PENDING_SALE_CREATED/CONFIRMED/EXPIRED/CANCELLED`, `CALL_RECORDED/CALL_UNDONE`, `OWNERSHIP_UPLOADED/ASSIGNED/RELEASED/EXTENDED/AUTO_RELEASED`, `LIST_GENERATED/LIST_REGENERATED`, `SETTING_CHANGED` (with old and new), `DISPOSITION_RULE_CHANGED`, `DUTY_CHANGED/HOLIDAY_ADDED/LEAVE_ADDED`, `COST_SETTING_CHANGED` (owner-only visibility), `HR_REPORT_EXPORTED`, `CUSTOMER_EXPORTED`, `GO_LIVE_RESET`. The existing action names (`ASSIGN_CUSTOMER`, `UPDATE_STATUS_RULE`, and so on) stay readable. Secrets, passwords and tokens are never written into `before/after` (the helper strips known secret keys).

---

## 10. Calendar design (Asia/Karachi)

**Rule:** no code outside `src/lib/time.ts` and `src/lib/calendar.ts` may call `getDate()`, `getDay()`, `new Date(y, m, d)` or divide by `86_400_000` for calendar logic. Today these appear in `assignment.ts`, `actions/assignment.ts`, `agent/page.tsx`, `agent/callbacks/page.tsx`, `calling.ts`, `customer-aggregates.ts`, `scoring.ts` and the dashboard files; they are replaced as each area is touched.

`src/lib/time.ts` (pure): `karachiParts(instant)`, `karachiDateKey(instant)` (`"2026-10-17"`), `startOfKarachiDay(dateKey)`, `endOfKarachiDay`, `minutesSinceMidnightKarachi`, `addCalendarDays(dateKey, n)`, `formatKarachi(instant)`. Postgres `@db.Date` columns hold the Karachi date key.
`src/lib/calendar.ts` (pure; schedules and closures are passed in, so tests need no database):
- `dutyFor(who, dateKey, schedules, closures) -> { working, startMinute, endMinute, reason }` with precedence: per-person closure/override > scope closure (holiday) > per-person schedule > scope schedule.
- `isWorkingDay`, `addWorkingDays(dateKey, n, who)`, `nextWorkingTime(instant, who)`, `workingDaysBetween`, `isWithinDuty(instant, who)`, `lastWorkingHour(dateKey, who)`.
- `scope`: AGENTS (default Mon to Sat 09:00 to 18:00, Sunday off), WHATSAPP (default all 7 days, hours set by the manager), USER (override).
**Use:** "retry next working day", "pause N days", Order from Website 5 days, ownership clocks (calendar days for ownership, per requirement) and callbacks all go through these helpers. A callback set for a day off or after closing is moved to the next working time, the move is saved (`movedFrom`, `movedReason`) and the agent sees a notice. Agents on leave or off duty get no list. Daily lists exist only on working days; Monday's list is built from everything accumulated over Sunday. The WhatsApp file is generated for operator working days including Sunday; on the operator's day off the customers roll to the next working day (manager decision shown in the UI). Holidays are entered by the manager (list pre-filled with nothing; Q about the public-holiday list is in section 16).
**Tests:** Sunday skip, holiday skip, two holidays in a row, per-person leave, short shift, operator on Sunday, day-off roll-over, callback after closing, `addWorkingDays` across a weekend and holiday, midnight boundary Karachi vs UTC (the case that is wrong today), end-of-month, leap day.

---

## 11. Agent call workspace (7B)

**Screens/components (reusing the existing style and `copy-button.tsx`, `themed-select.tsx`, `product-combobox.tsx`):**
- `src/app/agent/page.tsx`: list screen grouped: callbacks due now, carried forward, owned due, rest of today. "Start calling", progress bar (claimed / confirmed / delivered vs PKR 100k, calls done, calls left), phone search box.
- `CallWorkspace` (client component, a modal dialog with focus trap and an X): header (name, large phone, one-click copy, one-line "why today", badges), history panels (orders, calls, WhatsApp, notes), suggestion + "same as last order" prefill, `DispositionButtons` (large buttons, number-key shortcuts 1 to 9, Enter to save), conditional fields (Follow Up quick buttons: tomorrow, 2 days, 5 days, pick date, preferred time; Ordered: items + punch date; Not Interested: reason; Complaint: required note), notes, duration.
- `src/app/agent/callbacks/page.tsx`: kept, uses the shared callback component.
**Server side (all Server Actions with `requirePermission` and row scoping; they replace `recordCallOutcome`):**
- `openCustomer(customerId)`: runs `evaluateEligibility`; if the customer became ineligible returns `{ blocked: reasons }`; otherwise returns a minimal DTO (not the whole database row). The popup shows the reason and automatically moves on.
- `saveDisposition(input)`: validates with zod (ranges, required fields per rule, no NaN), writes `CallLog`, updates pause fields, creates `PendingSale` / Stop entry / Callback in one transaction, audit entry, returns the next customer id.
- `skipCustomer`, `saveDraft`, `undoLastDisposition` (only the same agent's last call, within `UNDO_WINDOW_SECONDS`, voids the log, cancels the pending sale or Stop entry it created, recomputes pauses, audited).
- `nextCustomer(listId)`.
**Queue logic (pure, tested):** `pickNextUnhandled(list, handledIds, skippedUntil, now)` always returns the top-most item not handled and not currently skipped, regardless of which row was opened; `orderForBlock(list, block, now)` sorts by callbacks due, then best-window-now x value (until 7D exists: `priorityScore`), then carried forward and owned, then the rest; in the last working hour it returns everyone still uncalled. The list is frozen per time block (`DailyAssignment.blockKey`); it re-sorts only when the block changes or the agent presses refresh. Skip sets `skippedUntil` to the customer's next good window start, or moves to the end if none; a skipped customer does not return to the top immediately.
**Drafts:** `CallDraft` saved on close and every few seconds while typing (debounced); restored when the customer is opened again.
**Next.js notes from the docs:** Server Actions are POST endpoints and must authorise inside; use `useActionState`/transitions; they run one at a time from the client, so the popup keeps one action in flight and shows pending state; cache invalidation with `revalidatePath` or `refresh`.
**Tests:** pure queue functions (about 25 cases), disposition validation per rule, undo window edges, safety-check path, draft restore; a Playwright smoke test (Playwright is already a devDependency) for open -> save -> next customer.

---

## 12. What needs the real files, and the build order

**Needs the real etaps files (can be started with synthetic fixtures, finished with real ones):** report column names and aliases, date format, file stamp location, status words (`OrderStatusMap`), Created By usernames, product text format and the cut-off marker, the call-log export (date, time, agent, disposition, duration) and its quality, the WhatsApp bulk-sender format (step 6 only).
**Does not need them:** time and calendar helpers, phone rule, roles/permissions, settings registry, audit helper, security fixes, Stop list, disposition rules, pending sales and matcher (works on any `Order` shape), eligibility function, ownership and bulk upload, list generation, call workspace, capacity basic, tests infrastructure.

Order differs from REQUIREMENTS section 13 (foundations first, step 4 split, and, by the owner's decision, the WhatsApp daily file (T17) comes before pending sales, ownership, lists, the call workspace and the reports). Each task is one reviewable commit group; I stop after each for your "go".

**First milestone, in build order:** T0a (done, commit `c9f7672`), T0, T1, T2, **T3 (moved forward by the owner)**, T4a, T5a, T6, T7, T8, T9, T11, T17. T4a and T5a are the smallest slices of roles and settings that the others need (the WhatsApp operator role and login, the audit helper, the settings registry and the switches). The table below is in build order; T4b and T5b come straight after the milestone.

| # | Task | Tests | Size | Needs real files? |
|---|---|---|---|---|
| T0a | **DONE (commit `c9f7672`):** `scripts/backup-db.ps1` (specification in 13.3) and `docs/BACKUP.md`. Still open from this task: test against the local PostgreSQL once installed, `*.dump` line in `.gitignore` (moved to T0), the restore-test checklist (13.4) | script tested with a fake URL; real dump test waits for local PostgreSQL | S | No |
| T0 | **BUILT on the branch (97 tests, typecheck and lint pass): the guard (`src/lib/db-guard.ts`: strict on Windows and wherever Railway's own markers are absent; inactive on Railway's Linux servers, no new Railway variable), Vitest, scripts, migration-safety scan with the 3 applied migrations pinned, `.gitignore`. Not done on purpose: `engines` (waits for Railway's Node version, Q13). Waiting for you: create `gk_crm_dev` and `.env`.** Original scope: Dev database on this PC + `.env` + DB safety guard (refuses non-local `DATABASE_URL`; also guards `prisma/seed.ts` and `prisma/import-real-data.ts`, which delete or overwrite data) + test runner (Vitest, per the Next.js testing guide) + `npm run typecheck/test/lint` + automated migration-safety scan (3.6) + `engines` pinned to the Node major that Railway uses (Q13; the Owner reads it from Railway's build log) + `/samples` and `*.dump` in `.gitignore` | smoke test | M | No |
| T1 | **BUILT on the branch:** `time.ts`, `calendar.ts`, `date-range.ts` + the server-clock "today" copies replaced by Karachi business days in `assignment.ts`, `actions/assignment.ts`, `admin/assignments/page.tsx`, `agent/page.tsx`, `agent/callbacks/page.tsx`, `dashboard-metrics.ts`, `call-activity.ts`, `admin/reports/page.tsx`. `calendar.ts` is not wired in yet (used from T9, T17 and T13) | ~110 | M | No |
| T1b | **Time display and Follow Up pick-up (needs the Owner's decision, Q17):** all `toLocaleString(...)` calls show times in the SERVER's time zone, and `recordCallOutcome` reads the agent's `datetime-local` Follow Up pick (their local time) with `new Date(...)` on the server. If Railway runs in UTC, a follow-up the agent sets for 15:00 is stored as 15:00 UTC (20:00 Karachi) and shown as 15:00. Fixing display and parsing together (`parseKarachiLocalDateTime`, `timeZone: "Asia/Karachi"`) is correct for new data, but callbacks already stored under the old behaviour would then look 5 hours off, so it needs an owner decision and, if the live server is UTC, a one-off shift of open callbacks (an UPDATE of existing values, which needs your explicit approval) | ~10 | S | No |
| T2 | **BUILT on the branch (migration M3 rehearsed on the dev DB):** `phone.ts` (strict mobile rule, Q5 accept-and-flag), migration M3 (`phoneE164`, `phoneStatus`, `phoneIssue`, `PhoneConflict`, additive, with `SAFETY_APPROVED.md`), wired into CSV import, customer edit (an unchanged phone is never re-validated, so editing only the address still saves) and the Shopify sync and webhook (an invalid number is skipped and counted, not stored raw). Behaviour change: landline-style numbers the old 11-digit check accepted are now rejected on import and edit, and existing ones become `INVALID` in the new column only | ~90 | M | No |
| T3 | **BUILT on the branch (migration M1a rehearsed on the dev DB; 381 tests, typecheck, lint; HTTP smoke test, a 15-check browser test of the password screens and a CSV-import browser test all passed on the local dev server).** What changed beyond the list below: the failed-login counters live only in `LoginAttempt` (the `User.failedLogins` and `lockedUntil` columns were not added); a new agent must change the password at first login (`mustChangePassword`); the new password policy is 10 to 72 bytes with a letter and a digit and blocks the README demo passwords; `proxy.ts` no longer redirects `/login`, because a revoked cookie would loop; unknown-email failures are counted but not written to the audit log (no flooding); `agents/page.tsx` got the Reset password button; CSV import is one lookup per 500 rows and one transaction (2,014 rows in 3.0 s on the dev DB). **Security basics (moved forward by the owner, now right after T2):** login lockout (`LoginAttempt` table, time-based only) + equal-time password check, change-password, reset-password (by the Owner/`ADMIN` until T4a adds the Manager), `sessionVersion` + the DB-backed session check in `dal.ts` (rejects deactivated, locked or changed-version users; a token without a version counts as 0 so open sessions survive), input validation (zod) on all existing actions, CSV import in batches with size cap, security headers, health check. Migration **M1a**: new nullable or defaulted `User` security columns, `LoginAttempt`, `AuditLog.actorId` nullable + before/after (additive, 3.6) | ~30 | M | No |
| T4a | **BUILT on the branch (469 tests, typecheck, lint; M1b rehearsed on the dev DB; a 51-check browser test of all four roles passed on the local dev server).** What changed beyond the text below: M1b is three one-value migrations (`20261021100000_roles_add_owner`, `..100100_roles_add_manager`, `..100200_roles_add_whatsapp_operator`) so no migration adds several enum values at once (Prisma's advice for older PostgreSQL; Railway's version is still unknown, Q2), and the other enums wait for the tables that use them; the static "every action/page/route is guarded" test (`src/lib/guards.test.ts`) was pulled forward from T4b; the 12 existing admin pages got an Owner-only guard (`legacyAdmin.area`, or `shopify.manage`) and `admin/page.tsx` shows the dashboard to the Owner and a welcome to a Manager; Owner and Manager have a Users screen (create, deactivate, reactivate, reset password), the Owner cannot create another Owner and nobody can manage an Owner account through it; the existing `deleteAgent` action (removes only never-used agents) is untouched, and I suggest removing it in T4b because ground rule 10 says no user is ever deleted. **Roles, the slice the milestone needs:** migration **M1b** (the new `Role` values and new enums only), `permissions.ts`, `effectiveRole()` (`ADMIN` = `OWNER` in code, no data change, 8.1; the DB-backed session check already exists from T3), `proxy.ts` homes for the four roles (`/whatsapp` for the WhatsApp operator), user-management screen (the Owner creates the Manager and the WhatsApp operator; no user is ever deleted), `requirePermission` on every NEW action. Existing actions keep their current checks (ADMIN passes as OWNER) until T4b | ~25 | M | No |
| T5a | **BUILT on the branch (529 tests, typecheck, lint; a 44-check browser test of the new screen, the switches, the Owner-only settings, tampered forms and the audit rows; the daily assignment engine run once through the registry and restored). No migration, no schema change.** What changed beyond the text below: the registry holds 33 settings (22 business settings with the requirement defaults, including `WEBSITE_INVOICE_PATTERN`, the two Owner-only cost numbers, the six switches and the three older settings); only the ones with a default in the requirements are included (the capacity thresholds without a stated value, such as the ramp-up weeks, are not invented and wait for T15); the new Owner-only permission `switches.manage`; the new screen is `/admin/business-settings` (Owner and Manager; costs and switches are never loaded for a Manager, and the server refuses a tampered form); the assignment engine and the assignments page read `RECENT_ORDER_DAYS`, the lead target and the lead mix through the registry (same values by default), and `customer-scoring` reads the segment thresholds the same way; `updateStatusRule` now also records old and new values; a `Setting.updatedById` column was not added because the audit log already records who changed what. **Settings core, the slice the milestone needs:** registry with validation and owner-only flag, `writeAudit` helper (before/after), a minimal Settings page for the keys used by T6 to T17, the switches (`LEDGER_MODE` and so on, all OFF), the three existing settings moved into the registry with unchanged values | ~15 | S | No |
| T6 | Order ledger migration (M4/M5), `classifyOrder`, `groupPurchases` (24 hours from the FIRST order of a group, Q4), new `recomputeCustomerAggregates` written beside the old one (the old definition stays active until the ledger switch). The live "Ordered" outcome keeps creating its order until the pending-sales switch (T10, 13.6); nothing is removed here. Read-only count of leftover `source = 'SEED'` customers on the restored copy | ~35 | L | No (uses `Order` shape); the switch itself waits |
| T7 | **T7a BUILT (commit `216a475`, 132 tests):** xlsx reader (`exceljs`), header mapping from the real files, strict MM/DD/YYYY HH:mm dates, row checks, daily and weekly window checks, `parseReport` (see 5.10). **T7b next:** turn parsed rows into order records (classification, status map, replacement and test flags), `planUpsert`, `adoptLegacyOrders` (3.5) | ~60 | L | **Partly** (placeholders until real files) |
| T8 | Upload screens, upload history, username mapping UI, status-word UI, invalid-phone fix screen, "late report" status, reclassification job, legacy-adoption preview. Original uploaded files are kept in `ReportUpload.raw` for 90 days (Q11); a nightly job then sets `raw` to null (the summary row stays). **Created By missing (Owner decision, 21 Oct):** when the file has no Created By column (T7a only warns), the uploader must tick an explicit confirmation ("I know orders cannot be credited to agents from this file") before the upload is accepted, and the upload log (`ReportUpload.warnings` and the audit log) records the confirmation, who ticked it and when | ~15 + Playwright | L | Yes for final defaults |
| T9 | Disposition rules extension (M6) + Stop list (M7) + manager Stop list screen + download (audited) | ~30 | M | No |
| T11 | `evaluateEligibility` + `isDueForReorder` + explain page; includes the transitional `LEGACY_CALL_SALE` rule (section 7) until T10 exists | ~50 | M | No |
| T17 | **WhatsApp module, moved forward (owner decision).** WhatsApp operator login and `/whatsapp` dashboard (role from T4a); daily "due for reorder" list built with `evaluateEligibility` (channel WHATSAPP) and `isDueForReorder`; daily file with a configurable column layout (real bulk-sender format still unknown); "mark batch as sent"; operator calendar only (migration M8a: `DutySchedule`/`CalendarClosure` for the WhatsApp scope, default 7 days including Sunday, hours set by the manager); WhatsApp STOP reply goes to the Stop list (the operator may add only that reason); 10 per cent control group (selection rule in the unclear-points defaults, 16); 7-day WhatsApp credit; a small guarded change in the old assignment engine so a customer already in today's WhatsApp batch is not given to an agent (only when WhatsApp mode is ON). Bridges and release conditions are in 12 below and 12A | ~35 | XL | **Yes** (bulk-sender format; real ledger data) |
| T4b | Rest of roles: (add: remove or restrict the existing `deleteAgent`; the Manager's access to each existing screen, switching pages from `legacyAdmin.area` to their own permission; role change with `sessionVersion` bump;) row scoping so agents see only their own customers (Q8: minimal card from phone search), static "every action is guarded" test, existing actions moved to `requirePermission`, full permission matrix (8.2) | ~25 | M | No |
| T5b | Rest of settings: all registry keys, owner-only cost settings, disposition-rule "apply the agreed defaults" button (T9 data), audit viewer | ~15 | M | No |
| T10 | Pending sales (M7) + `matchPendingSales` + nightly expiry job + manager lists; removes the `LEGACY_CALL_SALE` bridge when switched on | ~35 | M | No |
| T12 | Ownership: bulk upload with preview, release job, day-45 warning list, manager screen (M8b) | ~30 | L | No |
| T13 | Duty hours / holidays / leave UI for agents, daily list generation with calendar + lock against double runs + value placeholder ranking | ~30 | L | No |
| T14 | Agent call workspace (section 11) | ~40 + Playwright | XL | No |
| T15 | Commission and progress reports, return rate, top-up, basic Capacity card, HR evidence export. **Also (Owner request, 25 Oct): re-classify already-saved orders when an etaps name's role is changed or corrected** (T8b only re-checks HELD orders): a preview first (how many orders move from which channel to which, and the effect on commission and the agents' credit), then a confirm step, one transaction, audit-logged with before and after; also links an etaps name to a CRM person | ~25 | L | No (accurate only with real data) |
| T16 | Etaps call-history importer | ~20 | M | **Yes** |
| T18 | Email intake (Apps Script guide, secret key, test button, late alert) | ~15 | M | Yes (compare with manual for 1 to 2 weeks) |
| T19 | Learning: best-time-to-call, expected value model, capacity forecast and cost-benefit | ~40 | XL | After 4 to 6 weeks of real data |
| T-SEC | **Next.js security upgrade (Owner decision, 21 Oct; must be done before the first release).** `npm audit --omit=dev` lists four Next.js advisories on 16.3.6 (cache poisoning of static pages, SSRF in image optimisation, two information disclosures). Target: 16.4.2 or newer. First read the relevant guides in `node_modules/next/dist/docs/` (this project's Next.js has breaking changes; see `AGENTS.md`) and the release notes between 16.3.6 and the target. Own tests (full suite, typecheck, lint, production build), a browser check of the login, agent, admin and WhatsApp areas and the CSV import on the local dev server, and its own commit; no other change in it. **Prisma tooling advisories** (`deepmerge-ts`, `mysql2` through the Prisma CLI packages): they are in the CLI/config packages the app does not call at run time, so they are dev-only in practice; they are re-checked here, not ignored, and a Prisma update is considered only if it comes with a plain fix | ~5 + browser check | S | No |
| T20 | Additive cut-over runbook and the switches (ledger, rules, pending sales, lists, workspace, WhatsApp) with before/after reports and release checklist (section 13); **no deletion or reset tooling** | ~10 | M | No (switching on waits for real files) |

Rough size of the first milestone (T0 to T17): about 4 to 6 weeks of focused work for one developer. Everything after it: another 4 to 6 weeks, before learning. These are estimates, not promises.
Interleaved hardening: the Shopify order sync and the `orders/create` webhook are switched off only after the ledger switch is on and you have confirmed that website orders appear in etaps (Q9, decided), `railway.json` health check (T3), `xlsx` replacement (T7), `seed.ts` and `import-real-data.ts` host guard (T0).

**Bridges needed because T17 now comes before T10, T12, T13, T14 and T15** (each is removed or replaced when the later task is switched on):
1. **No pending sales yet (T10).** The live agent's "Ordered" outcome still creates the old call-created order and a call log with outcome ORDERED. After the ledger switch those call-created orders no longer count as orders, so without a stand-in a customer the agent has just converted could receive a WhatsApp message. The eligibility function therefore has a transitional rule `LEGACY_CALL_SALE`: a non-voided call with outcome ORDERED, or a call-created order, within `RECENT_ORDER_DAYS` blocks both channels. It disappears when pending sales are switched on.
2. **No ownership yet (T12).** The owner-protection rule (7A) has no data, so an agent's regular customers would not be protected from WhatsApp. The old `assignedAgentId` is not used as a stand-in (it was set by the old engine and covers nearly everyone). **Release condition for the first real WhatsApp file (Q16, decided):** the agents' regular-customer lists have been uploaded through T12 first.
3. **Old agent lists (T13 not built).** Agent lists still come from the old engine. The WhatsApp list is built after the agent lists exist for the day, excludes anyone in today's pending assignments, and the old engine excludes anyone already in today's WhatsApp batch (the guarded change in T17).
4. **Calendar.** Only the WhatsApp operator's calendar exists (M8a); the agents' calendar screens arrive with T13. Until then the old duty toggle (`onDuty`) is unchanged.
5. **Roles and settings.** Only the slices needed (T4a, T5a). Row scoping of agent screens (T4b) and the rest of settings (T5b) follow immediately after the milestone, before T10, T12, T13, T14, T15. The security basics (T3) now come right after T2, before the roles slice.

---

## 12A. Which tasks are safe to deploy, and which must wait

"Deploy" always means a release through the gate in 13.2, done by the Owner from the Railway-CLI laptop, outside the agent's working hours. "Switch" means turning new behaviour on with a setting; every switch is a separate decision by you and is reversible by turning it off.

| Task | Does it change what the live agent sees or does? | Safe to deploy (additive, live workflow unchanged) | Must wait for the real etaps files |
|---|---|---|---|
| T0a backup script | No (local tool) | Not deployed; used from the first release | No |
| T0 tooling, guards, tests | No runtime change | Yes (no behaviour change; ships with the next release) | No |
| T1 time and calendar helpers | Yes, one visible fix: the "day" now rolls at Karachi midnight, not at 05:00; during agent hours nothing visibly changes. Dashboard and call-activity windows, the callbacks page and the 14-day revenue chart use Karachi day boundaries. No stored value changes | Yes, after review and announcing the fix to the agent | No |
| T1b time display and Follow Up pick-up | Yes: times shown to the agent and the stored Follow Up time would change | **Wait** for the Owner's decision (Q17) | No |
| T2 phone rule + M3 | Slightly stricter phone checking in customer edit and CSV import | Yes (migration additive, rehearsed on the restored copy first) | No |
| T3 security basics (moved forward, right after T2) | Yes: login lockout, validation messages, headers, health check, DB-backed session check | Yes, with care: CSP first in report-only mode; validation tested against what the live agent actually enters; lockout is time-based so the Owner cannot be locked out for good; open sessions must survive the release (token without a version counts as 0); migration M1a rehearsed on the restored copy | No |
| T4a roles, minimal slice | Possible (all logins pass through it) | **Only** with `ADMIN` = `OWNER` in code, tested on the restored copy with the real admin and an agent account; released alone | No |
| T5a settings core + switches | New Settings page; old settings keep working; all switches OFF | Yes | No |
| T6 order ledger schema (M4, M5) + new calculations beside the old ones | No (switch OFF; old totals and the "Ordered" outcome unchanged) | Schema and code: yes. **Ledger switch: wait** | Status-word map and classification defaults need the real files before the switch |
| T7 etaps parsing library (pure code) | No (not wired in) | Yes (nothing calls it) | Default column names and status words are placeholders: **do not enable for production use until checked against the real files** |
| T8 upload screens, username mapping, invalid-phone screen, legacy-adoption preview | New manager screens only | May be deployed hidden for the Owner | **Wait** before the first real upload |
| T9 Stop list + disposition rule extension (M6, M7) | Yes when switched on (new outcomes Wrong Number, Complaint, new pause defaults) | Schema and screens: yes. **Rules switch: wait** for your approval and a short briefing of the agent | No |
| T11 eligibility function + explain page | Explain page is read-only; function unused until the WhatsApp list (T17) or the lists switch | Yes | No (real use needs T8 data) |
| T17 WhatsApp module (moved forward) | New WhatsApp operator screens and accounts; one small guarded change in the old assignment engine (only when WhatsApp mode is ON) | Schema (M8a) and screens: yes, WhatsApp mode OFF. **The first real daily file waits for ALL of:** ledger switch ON with real etaps data loaded and checked (T8); you have confirmed website orders appear in etaps (Q9); the Stop list backfill and rules switch done (T9); the real bulk-sender file format (layout only); agents' regular-customer lists uploaded through T12 (Q16, decided: lists first); the bridge rules in section 12 in place | **Yes** (ledger data and bulk-sender format) |
| T4b agent row scoping, full permission matrix | Yes: an agent can no longer open another agent's customer; the live agent's own screens must be tested | Yes, after testing the live agent's normal path on the restored copy | No |
| T5b settings, rest | New Settings pages; owner-only cost settings | Yes | No |
| T10 pending sales and matching | Yes: "Ordered" stops creating an order and creates a pending sale | **Wait**: useless and harmful without working report uploads (every sale would expire) | **Yes** |
| T12 ownership | Manager screens only; the old auto-assignment stays until the lists switch | Yes (adds data only after the manager's upload) | No |
| T13 new daily lists | Yes: replaces how lists are built | **Wait** (the rules use etaps orders) | **Yes** |
| T14 call workspace | Yes: new popup flow | **Wait** until T10 and T13 are switched on (it relies on pending sales); can be previewed by the Owner earlier | After T8 and T10 |
| T15 commission, progress, capacity reports | New reports | **Wait** (numbers are only meaningful with real ledger data) | **Yes** |
| T16 call-history importer | Adds history rows | **Wait** | **Yes** (export format) |
| T18 email intake | Off by default | **Wait** (1 to 2 weeks of manual comparison first) | **Yes** |
| T19 learning | Changes list order | **Wait** (4 to 6 weeks of real data) | **Yes** |
| T20 runbook and switches | Switching changes behaviour | Tooling: yes. **Each switch waits** for its prerequisites above | Yes for the ledger switch |

Rows are in build order. The first milestone is T0a, T0, T1, T2, T3, T4a, T5a, T6, T7, T8, T9, T11, T17; T4b and T5b follow it. At every step the old screens and rules keep working until their switch is turned on, and a code rollback (redeploy of the previous snapshot) is possible because the schema only ever grows.

---

## 13. Release gate, backup and additive cut-over (replaces the earlier "go-live data reset")

The earlier plan deleted sample data and demo users and reloaded everything. That is withdrawn: the live database holds real data and a live agent works in it. **Nothing in this plan deletes, resets, truncates or re-seeds anything, and no step needs downtime for a data wipe.**

### 13.1 Facts this section relies on (from the Owner, 19 Oct)
- The live CRM on Railway holds real customers, orders and call history; one agent uses it every day.
- `admin@grannis.kitchen` is the real Owner/admin account and must be kept.
- Railway is not connected to GitHub. Releases are made manually with the Railway CLI from another laptop (so the code on Railway is whatever was last uploaded from there). Nothing is deployed from this branch by me.
- `npm run start` runs `prisma migrate deploy`, so a release that contains a migration changes the live schema the moment the app boots.
- Ground rules still apply: I never connect to the live database, never run a migration, seed or deploy against it, and never ask for or print its address or any secret.
- (`docs/GROUND_RULES.md` rule 10 still mentions a "go-live data reset". It conflicts with this section; I suggest changing that rule in a separate small commit once you agree: Q14.)

### 13.2 The release gate: no deployment to Railway until ALL of these are true
**(a) A fresh backup exists on at least two devices.**
- Made with `scripts/backup-db.ps1` (13.3) from a `pg_dump` custom-format dump, on the day of the release and after the agent has finished working (so it contains the latest data); an older dump does not count.
- At least two physical copies on different devices (for example the release laptop and this PC, or an external drive), each with the same SHA-256 (the script writes a `.sha256` file; compare on each device).
- Stored outside the repository, on an encrypted disk or inside an encrypted archive (it contains customers' phone numbers and addresses); never in a public or shared cloud folder.

**(b) It has been restored successfully into a local test database.**
- Restore procedure and checks in 13.4. Passing means: `pg_restore` finished without errors, row counts match the counts recorded at backup time, `prisma migrate status` against the restored copy shows the state we expect, the app starts against it, the Owner login works, an agent login works, and the call-logging screen works.
- The new migrations in the release are then applied to that restored copy (a rehearsal), and the before/after row counts and key-column checksums must be identical (rule 5 in 3.6).

**(c) The live code has been compared with the code being released.**
- Procedure in 13.5. Passing means: the code that is actually running on Railway is known; every difference between it and this repository's starting point (`main`) is either already included in the release or consciously rejected; and the live database schema and `_prisma_migrations` history are known to match what the release's migrations expect (no schema drift).

**Database guard check (from T0):** the code refuses non-local databases except on Railway's own servers, where it detects Railway automatically (Linux plus a `RAILWAY_*` variable that Railway sets itself) and stays inactive, so no variable has to be added. Before the first release containing it, the Owner confirms by variable name that Railway provides at least one of the markers, and the post-release smoke test proves the app started (exact behaviour table in `docs/BACKUP.md`).

**Etaps daily report check (Owner request):** before the daily etaps upload goes live, the daily report must include the **Order Status** and **Created By** columns. The real "Yesterday Etaps Report" sample has neither, so it is refused (no status means delivered and returned orders cannot be told apart; no Created By means orders cannot be credited to an agent). The Owner confirms with a real file from etaps that both columns are present.

**Order history and backfill before LEDGER_MODE is turned on (Owner request):** first import the etaps order history (6 to 12 months) and run the backfill script's dry run (T-backfill, its own task with its own approval, dry run and duplicate-invoice check before any write). Reason: once `LEDGER_MODE` is ON, customers' totals exclude the orders created by the older "Ordered" call outcome (source SEED) and superseded orders, so the totals of those customers drop until the real etaps orders are loaded. The dry run lists how many customers change and by how much; the Owner reads it before the switch is turned on.

**WhatsApp candidate scan timing (Owner request):** before the first real daily WhatsApp file, time the candidate scan (`findWhatsappCandidates`, T17c) on the restored real backup (never on the live database). It reads every customer with an order, 1,000 at a time; it was only run on the 207-customer dev database. Record the seconds and the memory next to the T17 release gate. If it is too slow, narrow the customer pre-filter before release. **Done 29 Oct 2026 on the restored real backup (41,687 customers, 55,159 orders, local copy `gk_live_restore`):** the candidate scan took 7.5 s (37,201 candidates, peak process memory about 350 MB); "Make today's file" end to end (rolled back) 7.5 s (221 messages + 29 control = 250, 36,951 cut by the daily limit); the totals recalculation for all customers 7.8 s (slowest 1,000-customer chunk 0.2 s, peak memory about 480 MB). No narrowing is needed. Memory on Railway still has to be compared with the Owner's figure.

**The SEED orders are real sales (Owner instruction, 29 Oct 2026):** the live database has 127 orders with `source = 'SEED'` (13 to 29 Oct 2026, 125 customers, 140 items, Rs 389,050). They are NOT demo data: the old "Ordered" call outcome labels every order an agent records with `SEED`. They are real agent sales. Nothing, at any stage, may delete, hide, flag as test, archive or overwrite them: not a clean-up script, not a migration, not the ledger backfill, not pending-sale matching. When `LEDGER_MODE` is ON they do not count in the customer totals (125 customers' totals drop by one order each in the real-volume rehearsal, together with 162 customers who have returned or cancelled orders: 286 customers in all), so before that switch they must be matched to the real etaps orders (T10) or counted another way the Owner approves. Their label `SEED` is misleading; any rename is a separate, reversible change that is approved on its own.

**T-TEAM: team requests (Owner request, 5 Nov 2026; built before the history import; works with every switch OFF).**
- **A. Dashboard** (`/admin`, Owner and Manager; permissions `dashboard.view`, `callbacks.viewAll`, `blacklist.view`): claimed revenue for today, yesterday, last 7 days, this month, last month, overall or custom dates (Karachi days; the date is the day the sale was recorded in the CRM); agent-wise revenue; the converted orders with product names, amount, agent, customer and time; all agents' callbacks (`/admin/callbacks`, filter by agent, overdue/today/upcoming, "Unassigned" for customers with no agent); the read-only blacklisted list (`/admin/blacklist`; reason, date and agent come from the call that blacklisted the customer, or from the Stop list when the rules are ON; "Not recorded" for imports and manual edits). Revenue is labelled CLAIMED: not yet confirmed by etaps or delivery.
- **B. Daily numbers.** "Used of assigned" = the agent's numbers that day (new, carried, closed that day) that the agent called that day (shown as 90 / 100). Carry forward: an uncalled number stays with its agent on top of the next day's new numbers for at most `CARRY_FORWARD_MAX_WORKING_DAYS` (default 3) working days; each run of "Run daily assignment" first re-checks every carried number (ordered recently, blacklisted or on the Stop list, paused, callback set for a later day) and sends the ones that fail, or are over the limit, back to the pool. The limit and the re-check act only after the Owner turns on `CARRY_FORWARD_MODE` on the Assignments screen, after a preview (on the 29 Oct 2026 backup about 3,700 old pending numbers, about 740 per agent, were still carried from 12 Oct). Returned numbers are CANCELLED with `endReason`, never deleted; the customer keeps their owner. A deactivated agent's open numbers return at once, switch or not.
- **C. Dispositions** Power Off (counts as no answer, retry next working day in another window, counts toward the 3-no-answer pause), Call Dropped During Conversation (connected; retry about 30 minutes later or next working day), Already Called (no Stop list; 3 working days). Added by the audited button on the Disposition rules page (never by a migration). With RULES_MODE OFF: Power Off behaves like No Answer and Call Dropped like Busy (they copy those rows' current recontact days; the 30-minute retry exists only with the rules ON); Already Called waits 3 days.
- **D. Sale recorded by the Owner or Manager** (`/admin/sales`; permission `sales.recordForAgent`): credited to the original agent (default: last agent who called), with "recorded by" (`CallLog.recordedById`) and a required note, audit-logged. It counts in that agent's revenue and orders, not in attempts, conversion or "used". Commission: T15. CONFLICT with requirement 5.3 ("the CRM never creates an Order from a call"): it creates the same legacy order as the "Ordered" outcome; when pending sales exist (T10, `PENDING_SALES_MODE`) it must create a pending sale credited to the agent instead. The Call Activity screen does not yet show the "recorded by" mark.
- **Migration** `20261105100000_team_requests`: `CallLog.recordedById` (nullable, foreign key to User, index) and `DailyAssignment.endReason` (nullable). No data touched.

**T-CORRECT: correcting a call's disposition (Owner request, 10 Nov 2026; works with every switch OFF and with RULES_MODE ON).**
- **Who and where:** Owner and Manager (permission `calls.correct`; `callActivity.view` opens Call Activity to the Manager). A "Correct disposition" action sits on each call in Call Activity, on the Owner's customer page, on the converted-orders list (dashboard), on Record a sale (the recent list) and, through the call that created it, on each callback in Callbacks. A reason of at least 5 characters is required. Checked on the server.
- **What is kept:** `CallLog.originalOutcomeKey` (the very first outcome), `correctedById`, `correctedAt`, `correctionNote`; `outcomeKey` holds the corrected outcome. "Corrected by X from Y" shows wherever the call appears (also on the agent's own history). Every correction writes `CALL_DISPOSITION_CORRECTED` to the audit log (further corrections of the same call are in the log).
- **Consequences, as if the corrected disposition had been chosen at the original call time:** only when it is the customer's latest call, the customer's status, next contact date, pause, no-answer streak (rebuilt from the earlier calls), blacklist and Stop list are recomputed from the new disposition, dated from the original call (with RULES_MODE OFF from the status's own fields, with it ON through `applyDisposition`). A Stop list entry made by the wrong call is cleared with the written reason (audited `STOPLIST_CLEARED`); a corrected-to Stop disposition adds one. The callback the wrong call created is cancelled (`Callback.cancelledAt`, never deleted) or moved; a new Follow Up needs a date. **A call that is not the customer's latest** is corrected as a record only (its callback, Stop entry and order), and the screen says the customer keeps the state set by their later call.
- **A wrong "Ordered":** the linked order is voided (`Order.voidedAt`, `voidedById`, `voidReason`), after an extra confirmation. A voided order is kept, shown struck through, and left out of revenue, the dashboard, agent analytics, reports, campaign results, customer totals and aggregates, reorder timing, the WhatsApp candidate and credit queries, and the agent's purchase history. **This is the one allowed exception to "SEED orders are never hidden":** a deliberate, audited manager action on one order, with a reason; nothing is deleted and no script or migration does it.
- **Corrected to "Ordered":** no order is guessed. The user goes to Record a sale, credited to that call's agent; saving it puts the order on that same call (it becomes an Ordered call, with `correctedBy`), removes the wrong disposition's callback and Stop list entry, and audits it. Like every sale recorded here, it still creates the legacy order (conflict with requirement 5.3, to be replaced by a pending sale in T10).
- **Call Activity** also shows "recorded by" for sales a manager recorded (the earlier follow-up).
- **Migration** `20261110100000_call_correction`: `CallLog` (`originalOutcomeKey`, `correctedById` with a foreign key and index, `correctedAt`, `correctionNote`), `Order` (`voidedAt`, `voidedById` with a foreign key, `voidReason`), `Callback.cancelledAt`. All nullable; no data touched.

**T-AGENT: the agent call workspace (Owner request, 10 Nov 2026; requirements 7B; behind WORKSPACE_MODE, default OFF, so the Owner can switch it on and back off).**
- **Popup (switch ON):** clicking a number on the agent list (or Start calling) opens a popup: name, phone large with a one-click copy, a one-line reason it is on the list, warning badges (returned order, complaint in the last 90 days, owned by another agent; the pending-sale badge stays hidden until T10), all orders with items, amount, channel and status, previous calls with notes and agent, and the outcomes as large buttons with number-key shortcuts (1 to 9, then 0) and Enter to save. The extra fields are the same as before. "Same as last order" (when Ordered is chosen) fills the items from the customer's latest order that is not voided. Saving uses the existing call logging, unchanged. X closes it.
- **Next and Skip:** after saving, the popup opens the top-most unhandled customer of the list (callbacks due, carried forward, then today's), not the row after the one opened. "Skip for now" sets `DailyAssignment.skippedAt`; a skipped number goes to the bottom of the list (requirement 7B says "next good time window"; best-time-to-call 7D is not built, so the end of the list is used). A skip of a callback-only customer lasts until the page is reloaded. Each skip is audit-logged (ASSIGNMENT_SKIPPED).
- **Safety check on open (hard blocks only):** Stop list or Do Not Call Again, a pause that has not ended, an order recorded after the number was listed, or a number already worked. The popup says why and moves to the next customer. "Due for reorder" is not re-checked. A customer found by search is only blocked by the Stop list or Do Not Call Again.
- **Search:** the agent's own numbers by name or part of a phone; a whole phone number in any format also finds a customer who is not on the list (so a call can be logged for them). Other agents' customers are never found by name.
- **Stable layout for every role, whatever the switch:** the menu bar is sticky; table headings stick below it where the table is not inside a sideways-scroll box; the agent list keeps its order until "Refresh list" or a reload.
- **Team Analytics:** Assigned and the new Used column come from the same shared function as the dashboard (`usedOfAssignedByAgent`: new plus carried forward); the other columns were checked against the database; the table fits a 1366 px laptop.
- **Not in this task (later):** undo within 2 minutes, drafts, WhatsApp history in the popup, the progress bar.

**T-HISTORY: one-time import of the etaps order and call history, and the real daily export (Owner request, 11-12 Nov 2026; additive; no switch is needed to import, LEDGER_MODE is needed for the Uploads screen).**
- **Files:** `grannis-orders.xlsx` and `orders-YYYY-MM-DD.csv` (orders; year-first dates; no Created By or Order Source: `#...` = website, `YYYY/N` = manual, channel unknown), `grannis-call_recordings.xlsx` and the newest Call Recording Report (calls; day-first dates; the newest one has a title row and its data sits one column left of its headers from Cell Number on; both that and a re-saved aligned layout are detected, anything else is refused). A wrong date format refuses the whole file. No message shows customer values.
- **Status table** (src/lib/history/status.ts, shown on the preview): draft = skipped; merged / duplicate = skipped; order status cancelled = CANCELLED; the shipping status decides the rest (delivered; returned / Return Pending / Return in Progress; dispatched / In Transit / out for delivery / Picked By Courier / attempted / shipper advice = SHIPPED; shipment booked / ordered / hold = OPEN); a blank shipping status falls back to Ops status; an unknown word is held, never guessed. A draft is never a sale, but a draft from the last 30 days pauses contact until 14 days after the draft's own date (settings `DRAFT_WINDOW_DAYS`, `DRAFT_BLOCK_DAYS`).
- **Older orders without an invoice** are matched as in the uploads (same phone, Karachi day and total, one-to-one) plus two tie-break rules (a cancelled and a non-cancelled invoice: the non-cancelled one; k older orders and k invoices: paired in time order; an invoice is never used twice) and a near-match pass for pairs a day or two apart (total within Rs 250). A replacement (total 0 to 250) is never matched. Agent sales (SEED) are only reported, never changed.
- **Stale in-progress orders** (setting `STALE_ORDER_DAYS`, 45): older shipped / open orders stop blocking contact in the eligibility rules; a stale shipped order counts as a delivered purchase, a stale open order is ignored. Stored customer totals still count them.
- **Calls** go to a separate table (`ImportedCall`), never to `CallLog`, so dashboards, commission and the old assignment engine are not touched. Only calls to known customers are stored. Connected / busy / no answer as in requirement 5.2; inbound answered counts; IVR, robo and missed inbound calls are skipped. They count as call history for "recently called". The call-agent names are confirmed on `/admin/call-agents` (Owner and Manager) before the import runs. A manual order is credited to an agent only when a call that carries its Order ID happened at or before the order; later follow-up calls do not credit.
- **How it runs:** `scripts/history-import.ts` (stage, plan, aliases, orders, near, calls, credit), month by month, one transaction per month, safe to repeat, constant memory. The live run follows `docs/HISTORY_IMPORT.md` (dry run and receipt, typed confirmation tied to the host, fresh backup, resume). New customers get `nextContactDate` = their expected reorder date.
- **Real daily export:** the Uploads screen accepts `orders-YYYY-MM-DD.csv`. It is turned into the template layout with the same status table, checked as a rolling window (not dated after the export day, at most 62 days), drafts / merged / duplicates are left out, and a manual invoice without Created By counts as a sale with channel UNKNOWN and credits nobody.
- **Migration** `20261112100000_history_import`: new tables `HistoryImportChunk`, `CallAgentAlias`, `ImportedCall`, new enums, and two nullable `Order` columns (`historyChunkId`, `creditedAgentKey`).

**T-ASSIGN: assignments, agent history and the empty-queue fix (Owner request, 25 Nov 2026; additive; works with every switch OFF).**
- **The cause of the empty Today's Queue** (read on a restore of the 11 Nov backup): there is no date or timezone bug (all 10,080 assignment rows carry the Karachi day of their creation). The daily assignment is a manual button, and numbers only reach agents who are ACTIVE and on duty at the moment it is pressed. Mon 9 Nov: not pressed at all. 10 Nov: four agents were set INACTIVE, the run gave all 100 numbers to the one agent left, the four were reactivated three minutes later and nothing topped them up (3 Nov and the first run of 2 Nov the same). Carried numbers hide the gap for up to 3 working days, then the page goes blank too, and it said nothing in either case.
- **The agent's queue** now explains itself when empty (no run yet today / not active / off duty / older numbers went back to the pool / the run gave them nothing). **The dashboard** (Owner and Manager) shows a banner when today's run has not happened or active on-duty agents have no new numbers, with "Run now" or "Top up now". The Manager may press the daily run (permission `assignments.run`).
- **Daily Assignments** (`/admin/assignments`, Owner and Manager, date picker for past days): per agent Assigned (new + carried), Used, Remaining, Completed from the shared `usedOfAssignedByAgent`, so it equals Team Analytics and the agent's own header. "Top up now" runs the engine for ONE agent (it only fills what is missing; twice changes nothing). **On duty** is the way to take someone off for a day (Users page and here); Deactivate asks first and says it removes their numbers; a reactivated agent gets a "Top up now" button.
- **Assign by hand** (`/admin/assignments/manual`): one customer (search, or the Owner's customer page), a pasted or uploaded list of phones with a preview (not in the CRM, unusable phone, Stop list, refused for a reason, already with another agent, ready), or move one agent's remaining numbers to another (the source may be deactivated). Rules (`src/lib/assign/verdict.ts`): the Stop list (any active entry, Do Not Call Again, the old blacklist), an unusable phone and an unknown number are never assigned; any other refusal (recent order, pause, recently called ...) can be overridden by the Owner only, with a written reason of at least 10 characters; "already assigned to someone else" is a warning, moved only on the explicit choice; assigning never changes the customer's owner. Every batch is audited (`ASSIGNMENT_MANUAL`, `ASSIGNMENT_MANUAL_LIST`, `ASSIGNMENT_MOVED`, `TOP_UP_AGENT`, `UNASSIGN_CUSTOMER`).
- **Assigned numbers record** (`/admin/assignments/record`): every assignment with date, phone, customer, agent, how (daily engine, carried forward, manual, moved), status with end reason, who assigned it; filters by agent, date range, status and phone or name; CSV for Owner and Manager (audited). Older rows are labelled from the audit log (who pressed the daily run, older manual assignments).
- **Agent history** (`/admin/agents/[id]`, Owner and Manager, any agent including deactivated): calls and outcomes, sales (claimed and voided), revenue (claimed only), callbacks, assignments and the imported etaps calls linked through the confirmed call-agent names, over the dashboard's period filter; CSV per section (audited).
- **Migration** `20261125100000_assignments_manual`: `DailyAssignment` gets nullable `source`, `assignedById`, `movedFromAgentId`, `overrideReason`, `endedAt` (two foreign keys, two indexes). No data touched; old rows read as "daily engine".
- **T-SCHEDULE (next, planned only):** an automatic daily run on Railway. A Railway cron job calls a protected endpoint (secret in a service variable) at the time set in Settings (default 08:30 Karachi), on working days only (Mon to Sat); safe to run twice (it only tops up, and it skips when the run already happened today); every run is logged (the actor is the system); a failure writes an audit entry and shows a red banner on the dashboard until the next good run. Decided (Owner, 25 Nov 2026): no email, the dashboard banner is the alert; the carry-forward check runs in the same call, as it does when the button is pressed.
- **Migration** `20261111100000_assignment_skip`: `DailyAssignment.skippedAt` (nullable). No data touched.

**Small fix after T17 (Owner request, not yet done):** allow the same exclusion file to be uploaded again after its upload was undone (today the file checksum is unique, so it is refused).

**Next.js 16.4.5 (25 Nov 2026):** `next` and `eslint-config-next` are pinned exactly to 16.4.5, which fixes the seven Next.js advisories that `npm audit` listed for 16.0.0 to 16.4.4 (commit 8b07a0f, with a guard test in `src/lib/dependency-guard.test.ts`). 16.4.6 is not used yet (it adds automatic compression of route-handler responses; check the CSV downloads first).

**Railway: `railway.json` and the 1 Dec 2026 deadline (Owner decision, 25 Nov 2026):** Railway stops reading Config as Code files on 2026-12-01. `railway config migrate status` reports that no service in production reads Config as Code (the file is only picked up from a `railway up` upload). Decision: no Infrastructure as Code and no cutover now. The Owner sets the start command (`npm run start`), the healthcheck path (`/api/health`) and the timeout (300) directly in the Railway dashboard, so nothing depends on `railway.json` after 1 Dec. `railway.json` stays in the repo unchanged for now, and the `railway` package is not added. The dry run (`--service web --variables unmanaged --show`) produced: build `npm run build`, start `npm run start`, healthcheck `/api/health`, timeout 300, replicas iad 1, builder Railpack, variables managed false; that is the starting point if the task below is ever done.
- **Optional later task, T-IAC:** move the service settings into `.railway/railway.ts` (Infrastructure as Code), applied from the Railway CLI (`config plan`, then `apply`), with a test that the file keeps the values above. Needs its own plan and the Owner's go; `railway.json` is deleted only after the cutover.

**Next.js security upgrade before the first release:** task T-SEC (section 12) is done and committed, so the release does not contain the four known Next.js advisories.

**Postgres version check before M5 (Owner request):** M5 contains `ALTER TYPE "DataSource" ADD VALUE 'ETAPS'` inside a migration transaction, which needs PostgreSQL 12 or newer. Before M5 is released, confirm the live Postgres version is 12 or newer by reading it from the backup dump header (`pg_restore --list` on the dump shows "Dumped from database version"). If it is older, first release a separate one-line migration containing only that `ADD VALUE` statement, then M5 without it.

**Also required before a release (not part of the three gates above, but I will not call a release ready without them):** tests, typecheck, lint and production build pass on this branch and the results are shown to you; the release is tagged locally (for example `release-2026-11-01-1`, no push) and the tag is written in the release notes; your written "go" for that release in the same message; the release is planned outside the agent's working hours; the agent has been told about any visible change; a post-release smoke-test list is ready (Owner login, agent login, open a customer, log a call, callbacks page, health check); the rollback plan in 13.7 is ready.

### 13.3 Task T0a: `scripts/backup-db.ps1` (specification; not written yet)
Purpose: make a verified, restorable copy of any PostgreSQL database, safely, from a normal Windows machine. Intended to be run by the Owner (or whoever has the live URL) on the Railway-CLI laptop; it is also used on this PC for the local test database. I never run it against the live database and never see the URL.
Behaviour:
1. **Reads the connection URL only from an environment variable** whose name is a parameter (`-UrlEnvVar`, default `BACKUP_DATABASE_URL`, deliberately different from the project's `DATABASE_URL` so a dev `.env` can never be backed up by mistake or confused with live). It never reads a file and never accepts the URL as a command-line argument. If the variable is missing or empty it stops with a clear message that does not echo any value.
2. **Never prints, logs or stores the URL, the password or the host.** The URL is split inside the script; the password goes to the child process through `PGPASSWORD` (so it does not appear on a command line or in the process list) and the other parts through `PGHOST/PGPORT/PGUSER/PGDATABASE`. The log shows only a short fingerprint (first 8 characters of a SHA-256 of the host, port and database name) and whether the host is local or remote, so a human can tell two databases apart without learning any secret.
3. **Output location outside the repository:** `-OutDir` is required (for example `D:\GK-backups`); the script resolves it and refuses to run if it is inside the project folder or a git working tree. File name: `gk-crm_<fingerprint>_<YYYYMMDD-HHmmss-UTC>.dump`. The folder is created if absent; an existing file is never overwritten.
4. **Dump:** `pg_dump --format=custom --no-owner --no-privileges --file <path>` for the whole database (all tables including `_prisma_migrations`). It checks first that `pg_dump`, `pg_restore` and `psql` are on the PATH and that the `pg_dump` major version is not older than the server's (read with a read-only `SHOW server_version`), and stops otherwise.
5. **Verification with `pg_restore --list`:** runs `pg_restore --list <dump>` and requires exit code 0, a non-empty listing, and the expected tables present (`User`, `Customer`, `Order`, `OrderItem`, `CallLog`, `Callback`, `DailyAssignment`, `Setting`, `StatusRule`, `AuditLog`, `_prisma_migrations`). The listing is saved next to the dump as `<name>.list.txt`.
6. **Manifest and checksum:** writes `<name>.sha256` (SHA-256 of the dump) and `<name>.manifest.json` containing: UTC time, dump size, `pg_dump` version, server version, host fingerprint, the number of listing entries, and, from read-only `SELECT count(*)` queries, the row counts of the key tables (used later by the restore check). No secrets or personal data in the manifest.
7. **Failure handling:** any failed step ends with a non-zero exit code and a clear message; a partial dump is renamed to `.FAILED` (never presented as a good backup) and is not deleted.
8. **It never modifies the database** (read-only dump and counts) and never deletes anything it did not create in this run.
9. Final message tells the person to copy the `.dump` and `.sha256` to a second device and compare the SHA-256 there.
How it will be tested: against the local dev database only (T0a), including the failure cases (missing variable, output folder inside the repo, wrong password, `pg_dump` missing). `*.dump` and `*.list.txt` are added to `.gitignore` as a second safety net.

### 13.4 Restore test (gate b), step by step
Run on this PC against a separate local database, never the dev database and never a remote host:
1. Create an empty local database `gk_crm_restore_test` (same local PostgreSQL as in section 14).
2. `pg_restore --no-owner --no-privileges --exit-on-error --dbname=gk_crm_restore_test <dump>` (exit code must be 0).
3. Compare row counts of every table with the counts in the manifest; they must match exactly.
4. Point a scratch `.env` (local, ignored) at the restored copy, run `prisma migrate status` (expected result in 13.5 step 5), start the app, log in as the Owner and as an agent, open a customer, log a test call, check callbacks.
5. Rehearse the release's new migrations on this copy (`prisma migrate deploy` against the restored copy only), then repeat the row-count and checksum comparison for every pre-existing table: identical before and after.
6. Run the release's new code against the migrated copy and repeat the smoke tests; then also start the PREVIOUS code against the migrated copy to prove a rollback works.
7. Record the result (date, dump name, SHA-256, counts, pass/fail) in the release notes. A failed step blocks the release.

### 13.5 Comparing live code with the code being released (gate c)
Because Railway is not linked to GitHub, "main" may not be what is running.
1. **Get the live snapshot.** On the release laptop find the exact folder used for the last `railway up`; record `git log -1` and `git status` there if it is a git repo, otherwise zip the folder **excluding** `.env*`, `node_modules`, `.next` and `src/generated`. Bring it to this PC into a new empty folder outside the repo (for example `C:\GK-live-snapshot\2026-11-01\`). It must never contain secrets. If Railway can show or download the source of the currently running deployment, that is the better source; I cannot confirm this from here.
2. **Compare with this repository's starting point** (`main`, commit `6c55ee1`) using `git diff --no-index --stat` and a per-file SHA-256 manifest. Any difference is a change that exists live but not in GitHub (a hotfix or a config change). Each one is reviewed with you and either added to this branch as its own commit (so it is not lost) or explicitly rejected in writing. Nothing is overwritten blindly.
3. **Compare the release with the live snapshot** the same way, so you can see exactly what will change on Railway; the diff is attached to the release notes.
4. **Compare environment variable names** (names only, never values) needed by the release with those set on Railway, run by the Owner: `railway variables` output reduced to names.
5. **Compare the database structure (read-only), run by the Owner against the live database with the backup tooling variable:** list the applied migrations with their checksums (`SELECT migration_name, checksum, finished_at FROM "_prisma_migrations" ORDER BY 1`) and compare with the folders in `prisma/migrations` and with the SHA-256 of each file's raw bytes (repo files are LF-only, enforced by `.gitattributes` and a test; a checksum that differs only because the live copy was uploaded with Windows line endings is recorded in the release notes, not fixed by editing the live table); and run `prisma migrate diff --from-url <live, from an env var> --to-schema-datamodel prisma/schema.prisma --script` (it only prints SQL, changes nothing) to see any drift. The README says day-to-day work used `db push`, so the live schema may have no or an incomplete `_prisma_migrations` history; in that case `migrate deploy` could fail on start-up or try to re-apply old migrations. If so, a one-time "baseline" (`prisma migrate resolve --applied <name>`, which only writes history rows) is prepared and rehearsed on the restored copy first, and is done by the Owner after a backup. This is the single biggest technical risk of the first release (section 16).
6. **After the release** repeat steps 2 to 3 against what is then live and tag it; the tag name is recorded in the release notes so the next comparison starts from a known point.

### 13.6 Additive cut-over (replaces "delete the demo data and reload")
All steps add or flag; none removes. Each "switch" is a setting that defaults to OFF and is turned on by you, separately, when its prerequisites are met (12A). The live agent keeps the current screens and rules until their switch.
- **A. Preparation (no live impact):** dev database, backup script, tests, guards (T0a, T0).
- **B. Invisible foundations (deployed with the gate):** helpers, phone rule, security basics, roles with `ADMIN` = `OWNER`, settings registry, ledger schema with the old calculations still active (T1 to T6, schema only).
- **C. Shadow ledger (live workflow unchanged):** the Manager uploads the real daily and weekly etaps reports into the new ledger with the ledger switch OFF. Nothing the agent sees changes. We compare ledger totals with etaps, run the legacy-adoption preview (3.5), fix invalid phones, and map etaps usernames. This is where the real files are checked (12A).
- **D. Switches, one at a time, each with your approval, a short briefing for the agent, and a before/after report:** (1) **Ledger switch**: customer totals and "recent order" use etaps orders only; (2) **Rules switch**: Stop list, Wrong Number and Complaint outcomes, new pause rules (the Owner presses "apply the agreed defaults"; nothing is overwritten automatically); (3) **Pending-sales switch**: "Ordered" stops creating an order and creates a pending sale; (4) **Lists switch**: new eligibility-based daily lists and calendar; (5) **Workspace switch**: the new call popup; (6) later: ownership release rules, WhatsApp, learning.
- **E. Real data loads are additive:**
  - Full order history (6 to 12 months) goes through the same upsert by invoice: existing legacy orders are adopted (invoice number filled in) or marked superseded, never deleted, and totals are re-checked per customer.
  - Old call logs are added as new rows flagged `isImported`, de-duplicated against existing rows by agent, time and phone.
  - Each agent's regular-customer list adds ownership rows; nothing is removed from any agent.
  - The product list adds new products and updates existing ones by code+variant; products not in the file are left alone.
  - Users: the Owner creates the Manager and WhatsApp operator accounts (new rows). No account is deleted. Accounts that should no longer be used are deactivated (`agentStatus INACTIVE`, reversible), never removed. Everyone is asked to change their password (`mustChangePassword`), which does not require knowing the current one. Rotating `AUTH_SECRET` logs everyone out and is done by the Owner in Railway, outside working hours, when you decide.
  - Duty hours, days off, holidays, the area keyword list and the Owner's cost settings are entered through the new screens.
- **F. Hand-check** a sample of customers and orders against etaps; run the "why excluded" page on a few phone numbers; compare one day's totals.

### 13.7 Keeping the live agent working at every step, and rollback
- **Switches default OFF** (`LEDGER_MODE`, `RULES_MODE`, `PENDING_SALES_MODE`, `LISTS_MODE`, `WORKSPACE_MODE`), so a release changes nothing the agent uses until you turn something on.
- Old screens, actions and columns stay until their replacement is switched on and has run for a while; old columns are never removed.
- Sessions: `effectiveRole()` and a "version 0 if missing" rule mean existing logins survive a release.
- Login lockout is time-limited only (it can never lock the Owner out for good).
- Each release is smoke-tested on the restored copy (13.4) with an Owner and an agent account before it goes live.
- **Rollback:** redeploy the previous snapshot with the Railway CLI. This works because the schema only grows (new columns are nullable or defaulted, old ones remain) and the previous code ignores new columns and tables. Known one-way points: after T8, orders with no customer (invalid phone) may exist (F2); after the pending-sales switch, new sales are pending sales that old code does not show; the Role enum keeps its new values. These are listed in each release's notes. Restoring the database from a backup is a last resort only (it loses everything entered since the backup) and, if ever needed, is done into a NEW database and pointed to by the Owner, not over the live one.

---

## 14. Local development database

**Result of my read-only check (this PC):** `psql` not found, no `C:\Program Files\PostgreSQL`, no `postgresql*` Windows service, no Docker. Node v24.22.0 and npm 11.19.1 are installed (after you installed them). PostgreSQL is **not** installed.

**Why not `prisma dev`:** the README says the embedded `prisma dev` database was unreliable and capped at 10 connections. A normal local PostgreSQL has no such problem and supports `prisma migrate dev` (it needs permission to create a temporary "shadow" database).

**Steps for Windows (you do these; I will not install anything without your OK):**
1. Go to postgresql.org/download/windows and download the installer (EDB) for **PostgreSQL 17** (or the newest 17 or 16 release available; Railway runs a recent version, we will match its major version when you tell me which one).
2. Run it, accept the defaults (folder, port **5432**, components: PostgreSQL Server and Command Line Tools; you can untick pgAdmin and Stack Builder). When it asks, set a password for the `postgres` superuser and **write it down; never paste it into the chat or a file in the repo**.
3. Open the Start menu -> "SQL Shell (psql)". Press Enter for Server, Database, Port, Username (defaults), then type the `postgres` password.
4. Paste these three lines, replacing `CHOOSE_A_PASSWORD` with a new password only for the dev user:
   ```
   CREATE ROLE gk_dev LOGIN PASSWORD 'CHOOSE_A_PASSWORD' CREATEDB;
   CREATE DATABASE gk_crm_dev OWNER gk_dev;
   \q
   ```
5. In the project folder create the file `.env` (it is already ignored by git). Copy the lines from `.env.example` and set:
   `DATABASE_URL="postgresql://gk_dev:CHOOSE_A_PASSWORD@localhost:5432/gk_crm_dev"`, a long random `AUTH_SECRET` (I can tell you a one-line command to generate it), and `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` for local use only.
6. Tell me "dev DB ready". I will then (asking before each command): check the URL points to localhost without printing it; run `npx prisma migrate deploy` (applies the 3 existing migrations to the empty dev DB); run `npx prisma migrate diff` to check the migrations really match `schema.prisma` (see the `db push` warning in section 2.1); run `npx prisma db seed` (sample data and demo users, local only); start `npm run dev`.
7. **Make sure production can never be used:** (a) the `.env` file is the only place the URL lives; (b) T0 adds a guard that refuses to run any Prisma/dev/test/seed command when the database host is not `localhost`, `127.0.0.1` or `::1`; (c) before any command I check there is no `DATABASE_URL` already set in your Windows environment variables or terminal (a system variable would silently override nothing but could confuse; `dotenv` does not override an existing variable); (d) I never ask for or print the Railway URL; (e) Railway's own `prisma migrate deploy` stays the only production path.
8. Backup habit for the dev DB: from psql or `pg_dump` into a folder outside the repo before big migrations.

---

## 15. Known issues from the earlier review: verified in the code

| Issue | Verdict | Evidence | Fix (task) |
|---|---|---|---|
| No login rate limiting or lockout | **True** | `src/auth.ts` `authorize`, `src/lib/actions/auth.ts` `login`: no counter, no delay | `LoginAttempt` table (shared across Railway instances), lock after N failures per email+IP with an incremental delay, audit `LOGIN_FAILED/LOCKED`, generic message (T3) |
| `auth.ts` returns before bcrypt when user is missing (timing leak) | **True** | `if (!user) return null;` and the INACTIVE-agent early return both skip `bcrypt.compare` | Always run `bcrypt.compare` against a fixed dummy hash when the user is missing/inactive; same error for all cases (T3) |
| Numbers not validated (NaN/range) | **True** | `callDurationSeconds = Number(raw)` (NaN, negative, huge); `Math.max(0, Number(recontactDaysRaw))` and `Math.max(1, Number(value))` let `NaN` through (Math.max(NaN) is NaN, Prisma then errors); `updateSegmentThresholds` stores any `Number(raw)`; `quantity`/`newProductPrice` unbounded; `agentId` in `assignCustomerToAgent`, `bulkAssignCustomers` is not checked to be an existing, active AGENT; `updateStatusRule` does not check `key` | zod schemas per action with min/max and integer checks, shared `parseNumber`; assign actions verify agent role/status (T3, applied again in each later task) |
| CSV import: two queries per row, no transaction, no file cap | **True** | `importCustomersCsv`: `findUnique` then `update/create` inside a `for` loop; `await file.text()` with no size check. Note Server Actions also have a default 1 MB body limit | Batch lookups, `createMany` + batched updates in one transaction, size/row caps from settings (T3 for customers, T7 for reports) |
| Two admins clicking "Run assignment" at once can double-assign | **True (plausible, same-day)** | `generateDailyAssignments` reads counts and eligible rows then `createMany` with no lock, default read-committed transaction; the "no PENDING" check is application-level only | Postgres advisory lock (`pg_advisory_xact_lock`) per business date + the partial unique index "one PENDING per customer" (T13) |
| No admin password reset or change-password action | **True** | `agents.ts` has create/delete/toggle only; no password action anywhere | Change-password (own, requires old password), reset-by-Owner/Manager with `mustChangePassword`, increments `sessionVersion` (T3/T4) |
| `recordCallOutcome` labels call orders `SEED`; ORDERED creates two orders | **First half true; second half not as stated** | It sets `source: "SEED"` (line ~101). In the code I read, one `order.create` runs per submission, so a single submit creates ONE fake order. Two orders do exist in practice when the real order later arrives (Shopify sync or etaps) for the same sale, and nothing prevents a double submit. | Remove order creation entirely (T6); idempotency key per submit (T14) |
| `xlsx@0.18.5` known vulnerabilities (dev-only import script) | **Confirmed as dev-only today** | Listed in `devDependencies`; only imported by `prisma/import-real-data.ts`. `npm install` reported 12 high-severity advisories overall; I did not run `npm audit` (it contacts the network), so I cannot say which ones are `xlsx`. | The script is never run again (it deletes everything, T0 guard); the report reader gets a different library (T7); run `npm audit` with your OK at the start of T7 |
| `railway.json` has no health-check path; deprecated after 2026-12-01 | **First half true; second half not verifiable here** | `railway.json` has only `build` and `deploy.startCommand/restartPolicy*`; no `healthcheckPath`, no `/api/health` route exists. I cannot confirm the 2026-12-01 deprecation from the repository. | Add `/api/health` (checks DB with a cheap query) and `healthcheckPath` (T3); check Railway's current docs on the config format before 1 Dec 2026 |
| `next.config.ts` sets no security headers | **True** | File body is an empty `nextConfig` | Add `headers()` with CSP (Next.js CSP guide), `X-Content-Type-Options`, `Referrer-Policy`, `frame-ancestors`/`X-Frame-Options`, `Permissions-Policy`, HSTS; also `poweredByHeader: false`; set `serverActions.bodySizeLimit` explicitly (T3) |
| No tests | **True** | no test files, no test script or framework in `package.json`, no CI | Vitest per Next.js testing guide; every pure function test-first; CI on GitHub Actions running `typecheck`, `lint`, `test` (T0) |
| Timezone should use Asia/Karachi | **True and currently wrong** | `new Date().getFullYear()/getMonth()/getDate()` in `assignment.ts`, `actions/assignment.ts`, `agent/page.tsx`, `agent/callbacks/page.tsx`, plus `86_400_000` day maths everywhere; on Railway (UTC) the "day" rolls at 05:00 Karachi | `time.ts`/`calendar.ts` (T1), replaced everywhere it is touched |

Additional issues found while reading (not on your list):
- Any logged-in agent can view and edit any customer (`CustomerProfileView`, `updateCustomerDetails`, `recordCallOutcome` have no ownership check). Fixed by row scoping (T4).
- Role and `agentStatus` are only read at login; a deactivated or demoted user keeps working until the JWT expires (fixed in T4 with the DB-backed session check).
- `recordCallOutcome` completes every open callback of the customer, including other agents' (fixed in T14).
- `Order.deliveryStatus` defaults to "DELIVERED" (fixed in T6).
- `AuditLog` entries have no old/new values and `actorId` cannot be null for system jobs (T5).
- Shopify phone numbers are stored unnormalised (T2).
- `prisma/seed.ts` seeds demo users with README passwords and overwrites rules and settings, and `prisma/import-real-data.ts` deletes everything: neither may ever run against the live database (T0 host guard). If demo accounts with README passwords exist live, they are deactivated or forced to change password, never deleted (13.6 E).
- The Shopify webhook (`orders/create`) has HMAC verification (good) but writes orders that will duplicate etaps orders (Q9).

---

## 16. Risks, unclear points in REQUIREMENTS.md, and questions

### Risks
1. **Real file formats are unseen.** Mitigation: mapping layer, synthetic fixtures, shadow period comparing manual upload with email (section 3 of requirements), reject-don't-guess behaviour.
2. **Stale order status** between weekly reports can make the CRM contact someone whose order is already cancelled/returned or in progress. The requirements accept this; the 14/17-day rules absorb it. We will measure it in the first two weeks.
3. **Cancellation detection lag** (owner's assumption to verify with real files).
4. **Migrations on a live database with real data.** Railway runs `prisma migrate deploy` on every start (`npm run start`), so a bad migration can block start-up and a wrong one could alter data. Mitigation: additive-only rules enforced by an automated scan (3.6), hand-reviewed SQL, rehearsal on a restored copy with before/after counts and checksums, the release gate (13.2), releases outside working hours.
4a. **Schema drift / missing migration history on the live database.** The README says `db push` was used day to day, so the live `_prisma_migrations` table may be missing or incomplete, and `migrate deploy` could fail at start-up or try to re-run old migrations. Mitigation: the read-only comparison in 13.5 step 5 before the first release and, if needed, a rehearsed one-time baseline by the Owner after a backup.
4b. **Live code differs from this repository** (manual CLI releases): a live hotfix could be overwritten. Mitigation: gate (c), 13.5.
4c. **Legacy orders without invoice numbers** (imported once from `cust.xlsx`) can be double-counted when etaps history arrives. Mitigation: adoption preview, `supersededById`, never delete (3.5).
4d. **Backups contain personal data** (phone numbers, addresses): keep encrypted, on two devices, outside the repo and out of cloud folders; `*.dump` is git-ignored.
5. **Shopify vs etaps duplicates** (Q9).
6. **Learning/value model needs data**; until then `priorityScore` ranks lists, and the "PKR 100k expected sales" sizing is only the 130-lead guess.
7. **Commission disputes**: commission depends on matching; the unconfirmed list and audit log are the evidence. Rates and rules still open in the requirements.
8. **WhatsApp account quality**: messaging Stop-list or unengaged customers can lower the number's rating; the manager owns that decision (already in requirements).
9. **Personal data**: the repo and chat must never contain customer files. Sample files must live outside git (`/samples` ignored; T0).
10. **Single developer / long build:** tasks are small and independently reviewable to keep risk low.

### Unclear or contradictory points in REQUIREMENTS.md
*(Points 1 to 14: the Owner said "use your defaults", so the assumption written in each point is now the agreed default. Points 15 and 16 wait for the Owner's answers to Q3 and the sample files.)*
1. Section 3 says the daily list is built after "the previous day's report is loaded", but section 7C says Monday's list includes Sunday. That works only if the Sunday daily file arrives Monday before 07:00; confirm that is acceptable (the "report is late" banner covers it).
2. Section 4 "both orders kept for revenue until status says otherwise" vs the 24-hour merge: which order's status governs reorder timing if one is cancelled and the other delivered? I assume the group is final only when all are final, and "last countable order" ignores cancelled ones.
3. Section 5.1 "Day" = working day, but whose calendar for WhatsApp pauses (agents' or operator's)? I assume WhatsApp pauses use the operator calendar, call pauses the agent calendar.
4. Section 7 "recent order (14 days) ... order in progress" vs section 4 "reorder messages wait until the last order is final and about 17 days old": are the 17 days also applied to calls, or only to WhatsApp? I assume 14-day hard rule for both channels and the 17-day/final rule for WhatsApp "due" only. Please confirm.
5. "Last order cancelled or returned goes to a separate follow-up group": nobody is named as owner of that group (agent call? manager list?). I plan a manager-visible list that can be assigned to agents, no automatic contact.
6. Section 5.3 matching: whether an order punched by a CSR (not the agent) for a customer with a pending sale should confirm it, and what to do with a website order inside the window.
7. Section 6 says commission only for sales "from a call where the agent spoke to the customer"; imported etaps history is "Answered = talked" but without a recorded sale. These never create commission (assumed).
8. Section 5.1 "Ordered / Converted ... when will they need the next pack?" has no stated effect. I assume it only feeds learning/suggestions (a soft "due on" date), not a callback. Please confirm.
9. Section 9 "10 per cent control group not messaged" and section 1 "never-contacted control group": messages only, or calls too? Fixed members or rotating? A control member that an agent owns? I assume a fixed random 10 per cent of eligible, unowned customers, excluded from WhatsApp only, until you decide.
10. Section 8 says the WhatsApp operator sees "WhatsApp dashboard and daily file only", but section 7 says a WhatsApp STOP reply goes to the Stop list. I give the operator one narrow permission: add a Stop entry with reason WHATSAPP_STOP, nothing else.
11. Section 7B "agents see only their own customers" vs 5.3 "quick phone search for any customer": I assume the search shows a minimal card and allows logging a call; full history only for customers in the agent's scope.
12. Section 6A refers to "build step 4" for the basic capacity card while step 4 already contains almost the whole system; I split it (T13 to T15).
13. Section 3: "a customer who orders today can still appear on today's list" is accepted, but then the popup safety re-check cannot see the order either (it arrives at midnight). Only the Shopify live signal would fix it (later option).
14. Section 12 lists commission rates as open; the commission report is built as "delivered amount per agent" with rates configurable later.
15. Time of the file stamp "12:30 AM 10/17/2026": which field in the file or filename holds it?
16. The requirements mention three reference files (`CRM_Report_Templates.xlsx` and two SAMPLE files) that I cannot find.

### Questions for you (short answers are fine; defaults in brackets are what I will do if you say "use your defaults")
- **Q1** *(answered 19 Oct)* `admin@grannis.kitchen` is the real Owner/admin and is kept; ADMIN is treated as Owner in code, no row is changed (8.1). You create the Manager and WhatsApp operator accounts in the new screen.
- **Q2** *(answered 19 Oct: it holds real data.)* Still needed: what PostgreSQL major version does the Railway database run (so the local `pg_dump` and test database match), and was the live schema created with `prisma migrate deploy` or with `db push` (13.5 step 5)? Does the live database still contain any leftover sample rows (`source = 'SEED'`)? They would only be flagged, never deleted.
- **Q3** *(Owner will answer later)* Where is the report stamp ("12:30 AM") visible: file name, a cell, or only the email time? Please place `CRM_Report_Templates.xlsx` and the two SAMPLE files in a folder such as `C:\Users\Home\GK CRM\samples\` (I will ignore it in git) so I can read them. [Until then I build with synthetic fixtures.]
- **Q4** *(answered)* The 24-hour merge is measured from the FIRST order in a group.
- **Q5** *(answered)* A phone typed as 10 digits starting with 3 (Excel dropped the leading 0) is accepted and flagged `REPAIRED_LEADING_ZERO`.
- **Q6** *(answered: yes and yes)* An order punched by a CSR for a customer with an agent's pending sale confirms the sale; a website order inside the window is only flagged for the manager.
- **Q7** *(Owner will answer later)* Can etaps export CSV instead of xlsx? [If not, I use `exceljs`.]
- **Q8** *(answered: yes)* Agents' phone search shows only a minimal card for customers outside their own list.
- **Q9** *(answered)* Switch off the Shopify order sync and the `orders/create` webhook only AFTER the ledger switch is on and the Owner has confirmed that website orders appear in etaps.
- **Q10** *(answered: no)* No second Railway environment; the restore test on this PC (13.4) is the rehearsal.
- **Q11** *(answered)* Keep the original uploaded report files for 90 days, then clear the stored copy (3.3, T8).
- **Q12** *(answered: yes)* Public holidays and the area keyword list start empty and are entered by the manager.
- **Q13** *(answered)* Pin Node to the version Railway uses. Open: the Owner reads the Node major version from Railway's latest build log and tells me (T0 sets `engines`).
- **Q14** *(answered: yes)* `docs/GROUND_RULES.md` rule 10 is updated in a separate commit (no data or users are ever deleted; cut-over is additive).
- **Q15** *(answered)* The live code comes from the other laptop (zipped without `.env`, `node_modules`, `.next`, 13.5); backups live on this PC and on that laptop, and the Owner runs the backup script and the Railway CLI there.
- **Q17** *(new, T1b)* What time zone does the live Railway server use (Railway's default is UTC)? Can you check the time shown for a callback the live agent set a few days ago against the time they picked? If the live app currently stores and shows picked times as if they were UTC, do you want (a) the display and the Follow Up pick-up fixed for new callbacks only, leaving existing callbacks as they are (they would look 5 hours off), or (b) also a one-off, separately approved shift of the open callbacks, or (c) leave it as it is for now? [Default: (a), decided only after you confirm the server's time zone.]
- **Q16** *(answered: lists first)* Before the first real WhatsApp file (T17), the agents' regular-customer lists are uploaded through T12, so 7A's protection is in place. T12 therefore becomes a release condition for the first real WhatsApp file; T17 can still be built and tested before T12, but its first real use waits for T12 (12A).
