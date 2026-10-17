# GK Reorder CRM: design and build plan

Based on: docs/REQUIREMENTS.md v7 (17 Oct 2026), the code on branch `feature/reorder-engine` (commit 9042fd4), and the Next.js 16.3.6 guides in `node_modules/next/dist/docs/` (proxy, authentication, mutating-data, data-security, testing, serverActions config).
Status: PLAN ONLY. No code has been changed. Nothing here is built until you say "go" for a specific task (ground rule 3).

---

## 0. Summary in plain words

**What exists today.** A working call-centre CRM built before these requirements: customers, orders, agents, a daily list of 130 customers per agent, call logging, callbacks, campaigns and a Shopify connection. It has only two kinds of user (Admin, Agent). It was built on sample data.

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

**You do not have to read all of this.** Read this summary, section 12 (build order), section 14 (installing the database on your computer) and section 16 (my questions). The rest is the detail I will build from.

**Three things I could not see and need from you:** the files `CRM_Report_Templates.xlsx` and the two SAMPLE etaps files are mentioned in the requirements but are not in the repository or on this machine as far as I can see; PostgreSQL is not installed on this computer (nor Docker); and I do not know whether the Railway database currently holds real customers.

---

## 1. How to read this plan

- "Exists" means I read it in the code. File and function names are real.
- "Conflict" means the code does something the requirements say it must not.
- Sizes: S = under half a day, M = 1 to 2 days, L = 3 to 5 days, XL = more. These are rough; one task is delivered and reviewed at a time.
- Every task follows the ground rules: branch only, Prisma migrations only, pure functions with tests, server-side permission checks, audit log, settings not hard-coded, run tests + typecheck + lint and show the result.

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
| Conflict | **Shopify order sync vs etaps ledger.** Recommend: keep Shopify product/customer sync if wanted, switch OFF Shopify order sync and the `orders/create` webhook once the ledger is live (or, later, use it only as a "live website order" signal as the requirements suggest). Needs your decision (question Q9). |

### Section 3 Reports from etaps
| | |
|---|---|
| Exists | Nothing for etaps reports. `prisma/import-real-data.ts` reads a different file (`cust.xlsx`, columns "Invoice No", "Created At", "Status", "Shipping Status", date `DD-MM-YYYY`) once, wipes all data, and does not even store the invoice number. `src/lib/actions/import.ts` imports customers from CSV only. |
| Must change | Retire `import-real-data.ts` (it wipes the database; see go-live, section 13). |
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
| Conflict | `seed.ts` always runs `seedDummyData`, so running the seed on a real database inserts demo data and demo users. Must be guarded before go-live (section 13). |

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

Principles: only additive changes first ("expand"), data moved by safe SQL inside the migration, old columns removed in a later "contract" migration after the code stops using them. Every migration must apply to a database that already has data (ground rule 4). All timestamps are stored in UTC (`DateTime`); "calendar dates" (`@db.Date`) always mean the Karachi calendar date.

### 3.1 Enums

```prisma
enum Role { ADMIN OWNER MANAGER AGENT WHATSAPP_OPERATOR }   // ADMIN stays until the contract migration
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
Postgres detail: a new enum value cannot be used in the same transaction that adds it, so role values are added in one migration and ADMIN data is moved in the next (see 3.4).

### 3.2 Changed models

**User** (add): `mustChangePassword Boolean @default(false)`, `passwordChangedAt DateTime?`, `sessionVersion Int @default(0)` (to end sessions on role change, deactivate or password reset), `failedLogins Int @default(0)`, `lockedUntil DateTime?`, `lastLoginAt DateTime?`. Keep `agentStatus` (active/inactive for every role, not only agents) and `onDuty` (kept as a manual "pull out of rotation now" override; the calendar is the main source). Index `(role, agentStatus)`.

**Customer** (add):
- `phoneE164 String? @unique` (canonical identity, `+92XXXXXXXXXX`), `phoneStatus PhoneStatus @default(VALID)`, `phoneIssue String?`.
- `isTest Boolean @default(false)`, `controlGroup Boolean @default(false)`.
- Pause fields: `callPausedUntil DateTime?`, `whatsappPausedUntil DateTime?`, `pauseReasonKey String?`, `noAnswerStreak Int @default(0)`, `lastConnectedAt DateTime?`, `preferredCallTime String?`.
- Cache fields kept (`totalOrders`, `lifetimeValue`, `lastOrderDate`, `averageReorderDays`, `expectedReorderDate`, `deliverySuccessRate`) but recomputed from "countable" orders (see 5.8). New cache: `lastOrderAnyDate`, `lastOrderState`, `hasOpenOrder`.
- Existing `phone` (`0XXX-XXXXXXX`, unique) stays as the display/local form. `blacklisted`, `callingEligible`, `assignedAgentId`, `currentStatusKey`, `nextContactDate`, `attemptCount` stay for now but are no longer the source of truth (replaced by StopListEntry, eligibility function, CustomerOwnership, CallLog). They are dropped in the contract migration.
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
- Keep `deliveryStatus String` (legacy and Shopify) until the contract migration; stop writing the default.
- Indexes: `(channel, orderDate)`, `(customerId, orderDate)`, `(state)`, `(createdByUsername)`, `(lastUploadId)`.

**OrderItem**: no change now. Items are best effort; the order total is authoritative (requirement 4). Add `rawLabel String?` and make `productId` nullable later if the real product text cannot be matched (decision after seeing real files).

**Product** (add): `code String?`, `variant String?`, `sizeLabel String?`, `@@unique([code, variant])`. Existing `sku` like `1353-2` is split into code + variant by the migration (SQL `split_part`), where it matches the pattern.

**CallLog** (add): `calledAt DateTime` (backfilled from `createdAt`), `result CallResult?`, `source CallSource @default(SYSTEM_LIST)`, `dispositionNote String?`, `reasonCode String?` (price, taste, health, other), `isImported Boolean @default(false)`, `importBatchId String?`, `etapsAgentName String?`, `voidedAt DateTime?`, `voidedById String?`, `voidReason String?`, `timeWindowKey String?`. `resultingOrderId` is deprecated (no longer written; old rows keep it; dropped in the contract migration). Indexes `(customerId, calledAt)`, `(agentId, calledAt)`.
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
  raw Bytes?                    // original file kept for re-checking (retention decided in Q)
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

### 3.4 Migration order (each is a separate `prisma migrate dev` migration)

| # | Migration | What it does | Existing data |
|---|---|---|---|
| M1 | `roles_expand` | Add OWNER, MANAGER, WHATSAPP_OPERATOR to `Role`. Add new enums. `AuditLog.actorId` nullable + before/after. User security columns. | No row changes. |
| M2 | `roles_data` | `UPDATE "User" SET role='OWNER' WHERE role='ADMIN'` (Q1 confirms who). | The seeded admin becomes OWNER; agents untouched. |
| M3 | `phone_e164` | Add `phoneE164`, `phoneStatus`, `phoneIssue`. Backfill from `phone` in SQL (`0301-1234567` to `+923011234567`). Before creating the unique index, a `DO` block finds duplicates, keeps the oldest and writes the others to a `phone_conflicts` table with `phoneE164` left null, so the migration cannot fail on bad data. | All customers get an E.164 number; conflicts listed for the manager. |
| M4 | `order_ledger` | Order columns above; `customerId` nullable; backfill `state` from `deliveryStatus` (`DELIVERED`->DELIVERED, `RETURNED`/`COD_REFUSED`->RETURNED, `DISPATCHED`->SHIPPED, other->UNMAPPED); mark fake call orders (`source='SEED'` and a `CallLog.resultingOrderId` points at them) as `isSynthetic=true`. Add `DataSource.ETAPS`. | Old rows stay, flagged, ignored by the new aggregates. |
| M5 | `etaps_tables` | `ReportUpload`, `ReportRowIssue`, `EtapsUser`, `OrderStatusMap` (+ initial rows from the template once seen), `TestPhone` (seed `+923222222222`). | New tables only. |
| M6 | `calls_and_dispositions` | CallLog columns (`calledAt` = `createdAt`), StatusRule columns, add WRONG_NUMBER and COMPLAINT rules with `ON CONFLICT DO NOTHING`. Customer pause fields. | Existing call logs keep working. Rule defaults are set by the seed, not by the migration, so values the Owner already edited are not overwritten. |
| M7 | `stop_list_pending_sales` | `StopListEntry` (+ partial unique), `PendingSale`; backfill one DONT_CALL_AGAIN entry per `Customer.blacklisted = true` with note "migrated". | Blacklisted customers stay blocked. |
| M8 | `ownership_calendar` | `CustomerOwnership`, `OwnershipUpload`, `DutySchedule` (+ default rows: agents Mon to Sat 09:00 to 18:00, operator 7 days, hours TBD), `CalendarClosure`, `DailyAssignment` columns + partial unique, `CallDraft`, `AgentCost`, `LoginAttempt`. | No `assignedAgentId` conversion (see 7A). |
| M9 | `contract` (later, after the code stops using them) | Drop `ADMIN` role value (type recreate), `Customer.blacklisted/callingEligible/assignedAgentId/currentStatusKey` as appropriate, `CallLog.resultingOrderId`, `Order.deliveryStatus` default. | Done only after a backup and with your go. |

How existing data is preserved: no migration deletes or rewrites business rows; derived values are backfilled in SQL; unique indexes are created only after conflicts are set aside; every step is tried on a copy of the sample database first (dev DB: restore -> `migrate deploy`) before it is ever applied anywhere else. Production (Railway) is only changed by Railway running `prisma migrate deploy` after you merge and deploy. I never connect to it.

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
3. `PENDING_SALE` (a PENDING sale exists).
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
- Existing `ADMIN` users become `OWNER` (M2). Demo agents stay `AGENT`. No new demo users are created.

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

Order differs slightly from REQUIREMENTS section 13 (foundations first, step 4 split). Each task is one reviewable commit group; I stop after each for your "go".

| # | Task | Tests | Size | Needs real files? |
|---|---|---|---|---|
| T0 | Dev database on this PC + `.env` + DB safety guard (refuses non-local `DATABASE_URL`) + test runner (Vitest, per the Next.js testing guide) + `npm run typecheck/test/lint` + `engines` Node version + `/samples` in `.gitignore` | smoke test | M | No |
| T1 | `time.ts`, `calendar.ts` (+ fixing `today()` copies) | ~40 | M | No |
| T2 | `phone.ts` + migration M3 + wire into CSV import, customer edit, Shopify | ~40 | M | No |
| T3 | Security basics: login lockout + equal-time compare, change-password, reset-password, `sessionVersion`, input validation (zod) on all existing actions, CSV import in batches with size cap, security headers, health check | ~30 | M | No |
| T4 | Roles + permissions + `dal` + `proxy` + DB-backed session check + row scoping + static "every action is guarded" test + migrations M1/M2 + user management UI | ~35 | L | No |
| T5 | Settings registry + `writeAudit` + settings pages (owner-only keys, validation) | ~20 | M | No |
| T6 | Order ledger migration (M4/M5), `classifyOrder`, `groupPurchases`, new `recomputeCustomerAggregates`, stop creating fake orders (remove order creation from `recordCallOutcome` and stop writing `SEED`) | ~35 | L | No (uses `Order` shape) |
| T7 | Etaps parsing + mapping layer + validation + window checks + `planUpsert` (pure, fixtures) | ~60 | L | **Partly** (placeholders until real files) |
| T8 | Upload screens, upload history, username mapping UI, status-word UI, invalid-phone fix screen, "late report" status, reclassification job | ~15 + Playwright | L | Yes for final defaults |
| T9 | Disposition rules extension (M6) + Stop list (M7) + manager Stop list screen + download (audited) | ~30 | M | No |
| T10 | Pending sales (M7) + `matchPendingSales` + nightly expiry job + manager lists | ~35 | M | No |
| T11 | `evaluateEligibility` + explain page | ~50 | M | No |
| T12 | Ownership: bulk upload with preview, release job, day-45 warning list, manager screen (M8) | ~30 | L | No |
| T13 | Duty hours / holidays / leave UI, daily list generation with calendar + lock against double runs + value placeholder ranking | ~30 | L | No |
| T14 | Agent call workspace (section 11) | ~40 + Playwright | XL | No |
| T15 | Commission and progress reports, return rate, top-up, basic Capacity card, HR evidence export | ~25 | L | No (accurate only with real data) |
| T16 | Etaps call-history importer | ~20 | M | **Yes** |
| T17 | WhatsApp module (batches, daily file with configurable layout, operator dashboard, control group, credit) | ~30 | L | **Yes** (format) |
| T18 | Email intake (Apps Script guide, secret key, test button, late alert) | ~15 | M | Yes (compare with manual for 1 to 2 weeks) |
| T19 | Learning: best-time-to-call, expected value model, capacity forecast and cost-benefit | ~40 | XL | After 4 to 6 weeks of real data |
| T20 | Go-live reset tooling and runbook (section 13) | ~10 | M | No |

Rough total before WhatsApp/learning: about 6 to 8 weeks of focused work for one developer; shorter if some items (HR report, capacity extras) are deferred. These are estimates, not promises.
Interleaved hardening: Shopify order sync switched off or re-keyed (T6 decision Q9), `railway.json` health check (T3), `xlsx` replacement (T7), `seed.ts` guard (T20).

---

## 13. Go-live data reset

Nothing here is run until you ask for the "go-live data reset" (ground rule 10). It will be done as a script plus a written runbook, rehearsed first on a copy of the sample database on this PC.

1. **Freeze** use of the CRM; announce downtime. Confirm which Railway project/database is live and that the Owner controls GitHub and Railway (requirements section 11).
2. **Backup:** the Owner takes a Railway Postgres backup/`pg_dump` and keeps it outside the repo; we test-restore it on the dev machine. I do not connect to production; the Owner runs the Railway steps, or gives explicit permission for a specific command.
3. **Identify sample data:** `Customer.source = 'SEED'`, orders flagged `isSynthetic` or `source = 'SEED'`, demo users by exact email list (the 4 seeded agents + any other demo), their call logs, callbacks, assignments, notes, campaigns and the audit rows of demo users. The script runs first in **dry-run** mode and prints counts per table; nothing is deleted until the Owner types the confirmation phrase with the database host fingerprint shown.
4. **Delete in dependency order inside one transaction:** `CallDraft, PendingSale, StopListEntry, CustomerOwnership, Callback, DailyAssignment, CallLog, CampaignMember, Campaign, CustomerNote, OrderItem, Order, Customer`, demo `Product`s (the real product list is loaded afterwards), demo `User`s and their `AuditLog` rows.
5. **Keep:** `Setting` (all), disposition rules (`StatusRule`), `OrderStatusMap`, report mapping, `TestPhone`, `DutySchedule`, `CalendarClosure`, `EtapsUser` mapping rows once real, the Owner account. Add a "GO_LIVE_RESET" audit entry.
6. **Load real data through the importers (order matters):** product list -> full order history (weekly layout, 6 to 12 months) -> old call logs (mapped as in 5.2) -> 30-day status refresh (weekly report) -> each agent's regular-customer list (7A) -> manager maps etaps usernames -> manager confirms duty hours, days off, holidays for agents and the operator -> owner enters margin and cost settings.
7. **Create real users** (Manager, agents, WhatsApp operator) with strong passwords and `mustChangePassword`; delete the demo accounts; rotate `AUTH_SECRET`; confirm no README demo password works.
8. **Hand-check** a sample of customers and orders against etaps; run the eligibility explain page on a few phone numbers; compare totals for a day.
9. Retire `prisma/import-real-data.ts` (it wipes the database) and guard `prisma/seed.ts` so `seedDummyData` and demo users are created only when `SEED_DEMO=true` and the host is local.
10. Rehearsal first: the whole sequence runs on the dev database with fake "real" files; only then the Owner schedules the real one.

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
| `xlsx@0.18.5` known vulnerabilities (dev-only import script) | **Confirmed as dev-only today** | Listed in `devDependencies`; only imported by `prisma/import-real-data.ts`. `npm install` reported 12 high-severity advisories overall; I did not run `npm audit` (it contacts the network), so I cannot say which ones are `xlsx`. | Script is retired at go-live; the report reader gets a different library (T7); run `npm audit` with your OK at the start of T7 |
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
- `prisma/seed.ts` always seeds demo users with README passwords (T20 guard).
- The Shopify webhook (`orders/create`) has HMAC verification (good) but writes orders that will duplicate etaps orders (Q9).

---

## 16. Risks, unclear points in REQUIREMENTS.md, and questions

### Risks
1. **Real file formats are unseen.** Mitigation: mapping layer, synthetic fixtures, shadow period comparing manual upload with email (section 3 of requirements), reject-don't-guess behaviour.
2. **Stale order status** between weekly reports can make the CRM contact someone whose order is already cancelled/returned or in progress. The requirements accept this; the 14/17-day rules absorb it. We will measure it in the first two weeks.
3. **Cancellation detection lag** (owner's assumption to verify with real files).
4. **Migrations on a live database.** Railway runs `prisma migrate deploy` on every start (`npm run start`), so a bad migration can block startup. Mitigation: expand/contract, rehearse on a copy, ask you for a staging copy of the Railway project (Q10).
5. **Shopify vs etaps duplicates** (Q9).
6. **Learning/value model needs data**; until then `priorityScore` ranks lists, and the "PKR 100k expected sales" sizing is only the 130-lead guess.
7. **Commission disputes**: commission depends on matching; the unconfirmed list and audit log are the evidence. Rates and rules still open in the requirements.
8. **WhatsApp account quality**: messaging Stop-list or unengaged customers can lower the number's rating; the manager owns that decision (already in requirements).
9. **Personal data**: the repo and chat must never contain customer files. Sample files must live outside git (`/samples` ignored; T0).
10. **Single developer / long build:** tasks are small and independently reviewable to keep risk low.

### Unclear or contradictory points in REQUIREMENTS.md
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
- **Q1** Is the one existing admin account (`admin@grannis.kitchen` in the seed) the Owner? [Yes, becomes OWNER; you create the Manager and WhatsApp operator accounts.] Who is the real Owner login at go-live?
- **Q2** Does the live Railway database currently hold real customers (for example loaded from `cust.xlsx`), or only sample data? [Assume it may hold real data, so every migration is written to be safe.] What PostgreSQL major version does Railway run?
- **Q3** Where is the report stamp ("12:30 AM") visible: file name, a cell, or only the email time? Please place `CRM_Report_Templates.xlsx` and the two SAMPLE files in a folder such as `C:\Users\Home\GK CRM\samples\` (I will ignore it in git) so I can read them. [Until then I build with synthetic fixtures.]
- **Q4** For the 24-hour merge, measure 24 hours from the first order in a group (my default) or from the previous order?
- **Q5** A phone typed as 10 digits starting with 3 (Excel dropped the leading 0): accept and flag (my default) or reject?
- **Q6** Should an order punched by a CSR for a customer with an agent's pending sale confirm the sale [yes] and should a website order in the window only be flagged for the manager [yes]?
- **Q7** Can etaps export CSV instead of xlsx? [If not, I use `exceljs`.]
- **Q8** For agents: phone search shows only a minimal card for customers outside their own list [yes]?
- **Q9** Once the ledger is live, switch off the Shopify order sync and the `orders/create` webhook so orders are not counted twice [yes; keep Shopify customer/product sync only if you use it].
- **Q10** Can you create a second Railway environment (separate database) to rehearse migrations before they touch the live one? [Strongly recommended.]
- **Q11** Keep the original uploaded report file in the database for audit and re-checking (about 1 to 3 MB each, 90 days) [yes], or only the summary?
- **Q12** Public holidays for the calendar and the area keyword list (DHA, Clifton, and so on) will be entered by the manager later; are you happy for them to start empty? [Yes.]
- **Q13** Is Node 24 what you want on Railway too? [I will pin an `engines` version that matches Railway's runtime.]
