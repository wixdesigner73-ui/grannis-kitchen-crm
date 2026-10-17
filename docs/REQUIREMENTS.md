# GK Reorder CRM: requirements (v7, 17 Oct 2026)

Status: agreed in chat, not yet built. The CRM is in testing with sample data; real data is loaded at go-live.
v2: section 7A (agent-owned regular customers). v3: disposition list and rules, "Order from Website" earns no commission, "Don't Call Again" rule. v4: Wrong Number and Complaint dispositions, one Stop list with reasons, pause times editable in Settings. v5: Stop list download for owner/manager, Order Status and Created By columns, daily report timing. v5.1: weekly report Monday just after midnight. v5.2: cancellation visibility, manager maps etaps usernames, WhatsApp bulk format deferred. v6: agent call workspace (7B), duty hours and calendar (7C), learning the best time to call (7D). v6.1: etaps call log has date, time and agent; WhatsApp operator works Sundays with own shift/day-off controls. v7: capacity planning (section 6A): demand vs agent capacity, overtime vs hiring, owner-only cost settings.

## 1. Goal
- Cut paid social ads by getting existing customers to reorder through WhatsApp messages and calls from 5 agents.
- Context: ad spend about PKR 300k/day at ROAS 7 (about PKR 2.1M sales/day). About 45% of customers already return.
- WhatsApp break-even: a marketing message costs about PKR 13, so it beats ads if average revenue per message is above about PKR 91 (13 x 7).
- ROAS 7 is probably overstated for returning customers, so a never-contacted control group measures the real effect.
- Agent target is VALUE: PKR 100k sales per agent per day (not a number of calls).
- Commission is paid on DELIVERED orders only.

## 2. Systems and data flow
- Etaps = record for ORDERS from all channels. Invoices starting `#12xxxx` are Shopify-synced; invoices like `2026/11444` are punched by hand by call agents and the CSR team.
- CRM = record for CALL OUTCOMES (dispositions). Agents stop using etaps dispositions. Agents dial from the etaps dialer (they copy the number from the CRM).
- Customer identity = phone number (+92XXXXXXXXXX). Names are never used for matching.
- WhatsApp: etaps runs the official API on our own number with approved templates. CRM produces the daily file; the operator uploads it to etaps' bulk sender and marks the batch as sent in the CRM.
- A separate person answers WhatsApp replies and punches those orders in etaps with the WhatsApp channel.

## 3. Reports from etaps
- DAILY orders report (one row per order created that day) and WEEKLY STATUS report (last 30 days, current status). Column templates are in the file CRM_Report_Templates.xlsx and the two SAMPLE files.
- Confirmed (17 Oct): the reports WILL include the Order Status and Created By columns.
- Must have: #Invoice, Date, Contact Number, Total amount, Order Status, Order Source, Products. Very important: Created By, Order Shipped At, Delivery Date, Status Updated At. Nice to have: Delivery Charges, Payment Method, Customer name, City, Address, Cancel/Return Reason, Courier.
- File rules: one sheet, header in row 1, dates MM/DD/YYYY HH:MM, same column names every time. The CRM rejects files with the wrong headers or date format.
- Orders are matched by invoice number (idempotent upsert), so status changes update the same order and the order in which files arrive does not matter.
- Daily report timing (confirmed 17 Oct): etaps produces it just after midnight, for example stamped 10/17/2026 12:30 (AM), and it covers the PREVIOUS day (10/16/2026). The CRM checks that the order dates in the file are the expected day; it warns the manager about a wrong date, a missing day or mixed dates, and never silently accepts a file for the wrong day.
- Weekly status report timing (confirmed 17 Oct): produced every Monday just after midnight, like the daily report, covering the last 30 days up to Sunday. On Mondays two files arrive (daily for Sunday, weekly for 30 days). The CRM checks the weekly file covers the expected 30-day window and warns on gaps.
- Cancellations (owner's understanding, 17 Oct, to be verified against the first real files): an order cancelled on the same day it was created appears in the daily report with its cancelled status. An order created on an earlier day and cancelled later is only detectable in the weekly report. So between Monday reports the CRM cannot know about a later cancellation; the pending-sale, 17-day and 14-day rules below absorb this. During the first two weeks, compare real files against this assumption.
- Status freshness: between weekly reports, the status of an older order is not refreshed (the daily file only carries orders created that day). Reorder timing therefore waits for a final status or the 17-day buffer, and orders unresolved after 14 days go on the manager "check this" list. If this proves too slow, ask etaps for a second weekly or a daily "last 7 days" status report later.
- Lag to design around: today's orders only reach the CRM after tonight's midnight report, so a customer who orders today (for example on the website after the morning lists are made) can still appear on today's call or WhatsApp list. The 14-day recent-order rule covers every earlier order. If this causes visible duplicates, a later option is a live Shopify sync of website orders (the existing CRM already has a Shopify connection) to close the gap for website orders.
- Daily lists are generated each morning on working days (time is a setting, for example 07:00 Karachi) only after the previous day's report is loaded. If the report has not arrived, the manager gets a clear warning and decides whether to generate lists from older data (the lists then show a "based on older data" banner).
- First phase: manager uploads both reports manually. Etaps also emails its scheduled version; compare for 1 to 2 weeks (same rows, totals, invoice list). Switch to automatic after 7 good days, with a few days of shadow mode.
- Automatic intake is a switch in Settings (Email intake), off by default. It uses a secret key and a small Google Apps Script in the Gmail account (no Gmail login given to the CRM). Settings includes a step-by-step guide for non-technical users, a test button, a "report is late" alert (for example not received by 07:00) and a status line. Manual upload always remains available.

## 4. Order rules
- Total amount includes a flat PKR 250 delivery charge.
- Replacement = any order with Total amount of PKR 250 or less (settable). Not a sale, not a reorder, not counted for commission or target.
- Orders from the same phone within 24 hours count as one purchase for reorder timing (customers sometimes order twice by mistake). Both orders are kept for revenue until status says otherwise.
- Test orders (for example name "test", phone +923222222222) are ignored; manager keeps a list of test phones.
- Invalid phone numbers are flagged for the manager, never guessed.
- Product identity = code + variant together (for example 1353-2). Size comes from the product name; the variant digit is not reliable for size. Etaps cuts long item lists ("See more Products.."); use the order total for value.
- Manual (non-Shopify) orders are all labelled "Whatsapp" in Order Source today. With the Created By column confirmed, Settings holds a mapping table: each etaps username -> CRM person and role (call agent, CSR, WhatsApp operator). The MANAGER maintains this table inside the CRM (decided 17 Oct): every new username found in an uploaded report appears automatically as "unassigned" on the manager's screen, and the manager picks the person and role. An order created by a call agent counts as a call order; by the WhatsApp operator as WhatsApp; by CSR as CSR. Orders from unassigned usernames are held as "unknown source" until the manager maps them, then re-classified automatically. Fallback for any order still unclear: a manual order that matches an agent's pending sale counts as a call order, otherwise CSR/WhatsApp.
- Status timing: returns usually settle in 7 to 10 days. Orders still unresolved after 14 days go on a manager "check this" list. Reorder messages wait until the last order is final and at least about 17 days old.

## 5. Calls, dispositions and sales

### 5.1 CRM dispositions (agents record one after every call)
Pause times are the agreed starting defaults. Every one of them can be changed in Settings (section 5.4). "Day" in a pause means a WORKING day (section 7C).

| Disposition | What happens next |
|---|---|
| Ordered / Converted | Creates a PENDING sale with an "order will be punched on" date (default today, max about 7 days ahead). Optional field: when will they need the next pack? |
| Follow Up | Agent must set a callback date and time. Customer stays on that agent's list until then. This is the "call me after 2 or 5 days" case. It is not a sale. Optional field: customer's preferred time to call (morning / afternoon / evening / exact time). |
| Details on WhatsApp | Follow up in 3 days. Not sent a bulk WhatsApp message meanwhile. |
| Order from Website | Customer says they will order themselves. NO commission, NO pending sale. Wait 5 days (no calls, no WhatsApp), then eligible again. The system records whether a website order followed (for learning and reporting only). |
| Already Using | Pause 20 days. Optional note on which product they use. |
| No Answer | Retry next working day at a DIFFERENT time window than the failed attempt. After 3 no-answers, pause 7 days. |
| Busy | Retry later the same day (at least about 2 hours later) or the next working day. |
| Not Interested | Pause calls 60 days. Reason field: price, taste, health, other. |
| Don't Call Again | Goes to the Stop list (section 7). |
| Wrong Number / Not Reachable | Number marked invalid, goes to the Stop list, manager is told (manager can correct the number). |
| Complaint / Issue with last order | Goes to the Stop list for calls AND WhatsApp until the manager clears it (section 7). Agent writes a short note on the issue. |

### 5.2 Etaps call history (one-time import of old logs)
- Confirmed (17 Oct): the etaps call log has the DATE AND TIME of each call and which agent made it. The import keeps both, so the best-time-to-call learning (7D) starts with real data from the first day.
- Answered = "Talked, outcome unknown": counts as a recent contact, says nothing about interest.
- Not Answer = No Answer.
- Busy = Busy.
- Cancel = No Answer (the agent dialled, the customer did not pick up, and the agent cut the call). Not an order cancellation.
- Old history therefore teaches pick-up timing and frequency, not interest. Real learning of interest starts with CRM dispositions.

### 5.3 Sales rules
- A pending sale becomes CONFIRMED when the matching etaps order appears (the morning after, through the midnight report). The agent who recorded it gets the credit. Pending sales past their date plus a 2-day grace become EXPIRED and the customer returns to normal rules.
- Manager lists: unconfirmed/expired sales; call orders in etaps with no CRM sale.
- After saving "Ordered / Converted", the agent sees a reminder to punch the order in etaps.
- A quick phone search lets an agent log a call for any customer, not only those on their list.
- The CRM never creates an Order from a call.
- Every call is labelled by source: system list, agent's own pick (owned customer), callback, or manager-assigned. Conversion, order value and return rate are reported per source.

### 5.4 Settings for disposition rules (decided 17 Oct)
- Settings has a "Disposition rules" page where, for every disposition, the owner or manager can change the pause/retry time (for example No Answer: retry after 1 day, then after 3 attempts pause 7 days; Not Interested: 60 days; Already Using: 20 days; Details on WhatsApp: 3 days; Order from Website: 5 days; Follow Up: callback date required), the number of attempts before the longer pause, and whether a note/reason is required.
- Other values mentioned in this document are also settings, not fixed numbers: replacement limit (PKR 250), recent-order window (14 days), recently-called window (3 days), ownership window (60 days) and its warning (day 45) and 30-day wait, pending-sale maximum days ahead (7) and grace (2), unresolved-order alert (14 days), daily lead guess (130), list generation time, late-report alert time, duty hours and days off for agents and for the WhatsApp operator (7C), time-window length for learning (7D), capacity-planning thresholds (6A).
- Owner-only settings (decided 17 Oct): gross margin on orders, each agent's monthly cost, overtime rate (see 6A). The manager cannot see or edit these.
- A change applies to future calls only (past calls are not recalculated). Every change is saved in the audit log with who, when, old value and new value.
- Don't Call Again, Complaint and Wrong Number cannot be given a pause time: they always go to the Stop list.

## 6. Targets and commission
- Each agent's daily list is sized so expected sales (chance of order x likely order value) comfortably exceed PKR 100k; until data exists, 130 leads is the starting guess. Targets apply on working days only.
- Live progress bar per agent: claimed (pending), confirmed, delivered. Target progress uses claimed + confirmed.
- Commission report: delivered orders only, shown as "final" and "still settling". Returned/cancelled earn nothing.
- Commission is earned ONLY on delivered orders from a call where the agent spoke to the customer and recorded the sale (Ordered / Converted). Owning a customer gives NO extra commission and no commission on the customer's own website/WhatsApp orders (decided 16 Oct).
- "Order from Website" earns NO commission (decided 17 Oct): the agent's job is to convert the customer on the call, and a website order may already be claimed by paid ads, so it must not be paid twice.
- Manager sees each agent's return rate. Manager tops up an agent who reaches the target or runs out of good leads.

## 6A. Capacity planning: do we have enough agents? (decided 17 Oct)
Why: agents can dial only about 150 to 200 numbers a day, new customers keep arriving from website orders, and the system may find more worthwhile customers to call than the team can reach. The system must show how big that gap is so the manager can use overtime for small gaps and show evidence to HR for large, lasting gaps.
- Demand is NOT "everyone eligible". Every due customer is ranked by expected profit (chance of ordering x order value x gross margin). The high-value ones are for calls; the lower-value tail goes to WhatsApp (a PKR 13 message). Only high-value customers that no agent could call count as UNSERVED CALLING DEMAND. Sequences are allowed across days (for example WhatsApp first, a call a few days later for non-responders), but a customer is never in both lists on the same day.
- Daily Capacity card (manager and owner):
  - Demand today: customers worth calling, counting retries and callbacks (one customer usually needs about 1.5 to 2 dials).
  - Capacity today: agents on duty (from the duty calendar, 7C) times what each agent REALLY dials per day, taken from the last 4 weeks of their own data, not the 200 maximum; also conversations per day (connected calls).
  - Gap: customers not reached today, how many days late the oldest due customer is, and the PKR VALUE of the unserved customers.
  - Forecast: the next 14 and 30 days of demand, predicted from each customer's reorder cycle (the system already knows who becomes due when) plus the daily inflow of new customers from the website.
  - Status: Balanced / Small or short gap / Large and lasting gap, with a suggested action.
- Overtime vs hiring:
  - Overtime for a small or short gap (a few days, Eid or a campaign spike): the system says how many extra hours or dials per agent would clear it, and the expected extra sales.
  - Hiring for a gap that lasts (default: about 4 weeks in a row on a rolling average, not a one-day spike). The system shows the "next agent" value: because each added agent calls the next-best customers, each extra agent adds less than the one before. It shows the expected extra profit of agent number 6, 7 and so on against their cost and the ramp-up time (weeks before a new agent is productive, measured from the team's own data).
- Who sees what (decided 17 Oct): the OWNER enters gross margin, each agent's monthly cost and the overtime rate in Settings, and sees the cost-benefit comparison (overtime cost versus expected profit; hiring payback). The MANAGER sees demand, capacity, gap, days late and the PKR VALUE OF UNSERVED CUSTOMERS, and the status colour, but NOT the salary, overtime-rate or margin figures. If the owner has not entered costs yet, the status uses simple thresholds (gap as a share of capacity) and the cost comparison stays off.
- Evidence for HR: the manager can export a one-page report showing demand versus capacity over time, days late, and the PKR value left uncalled, with no salary or margin figures in it. The strongest evidence is conversion by how late the call was: if a call 10 days after the due date converts much worse than an on-time call, delay is costing money. The owner's version of the report adds the cost-benefit numbers.
- Also reported: customers who ordered by themselves (website/ads) while waiting in the uncalled backlog, as a rough indication of sales taken by paid ads instead of calls (an estimate, not proof).
- Cautions: numbers are rough and shown as "low confidence" for the first 4 to 6 weeks; before hiring permanently, run a 2-week test (overtime or a temporary agent calling the lower-ranked customers) and compare real conversions with the estimate; capacity planning never loosens the contact rules in section 7 (nobody is called just to fill capacity).
- Build note: a basic version (count of due customers against capacity, days late) comes with the manager tools in build step 4; the value-based demand, forecast and cost-benefit view come with the learning step (8), because they need the expected-value model.

## 7. Who may be contacted (hard rules; learning cannot override)
Not eligible if: on the Stop list; pending sale; order from ANY channel recently (default 14 days, settable) or in progress; called recently (default 3 days); in an "Order from Website" wait; last order cancelled or returned (goes to a separate follow-up group). A customer is in the call list OR the WhatsApp list for a day, never both. A customer in an agent's list today is not messaged on WhatsApp. The system must explain why any phone number is excluded.

### Stop list (decided 17 Oct, updated v5)
One Stop list holds every customer who must not be contacted, each with a REASON:
- Don't Call Again (customer asked not to be contacted)
- Complaint / Issue with last order
- Wrong Number / Not Reachable
- WhatsApp STOP reply

Rules:
- A customer on the Stop list is never called and never sent WhatsApp, on any platform, and is never included in any automatic assignment or list for anyone. This is the only thing the list does automatically.
- Only the owner or manager can see the Stop list and move a customer off it. Default is always "stay on the list". Example: for a Complaint, the manager decides when the issue is resolved and the customer is satisfied, then clears the customer, with a written note. The customer then returns to normal rules. For Wrong Number the manager can correct the number.
- Agents can add a customer to the Stop list (by choosing the disposition) but cannot remove one or view the whole list.
- Owner and manager can download the Stop list as a file (all reasons, filterable by reason) for manual use. The WhatsApp operator and agents cannot download it. Each download is written to the audit log.
- Caution recorded (not a rule): messaging people who replied STOP on WhatsApp can lower the WhatsApp number's quality rating, so any manual campaign to that group is the manager's decision and risk.
- Every move in or out is written to the audit log (who, when, reason, note).

## 7A. Agent-owned (regular) customers
Why: agents keep personal relationships with regular customers, call them when they judge the customer will order, and convert well. The system supports this instead of fighting it.
- Ownership gives priority and protection only, no money (see section 6).
- First-time setup: the MANAGER takes each agent's list of regular customers and bulk-uploads it in the CRM, assigning it to that agent. Agents cannot self-assign in bulk. Agent list sizes differ (some 200 to 300, new agents few), which is fine. The upload checks phone format, flags numbers already owned by another agent (manager decides who keeps them), flags Stop-list and test numbers, and shows a preview before saving.
- Everyone's clock starts on the upload date, so all agents begin on equal terms.
- Later additions: manager assigns single customers or batches from the pool at any time, including to new agents (system can suggest good unowned customers: high reorder rate, no owner). Manager can also reassign or remove ownership with a reason. Everything is written to the audit log.
- Owned customers appear on the owner's daily list when due; the rest of the PKR 100k target is filled from the pool. Owned customers still obey all hard rules in section 7.
- Release rule: if an owned customer has no sale from a call by that agent within the ownership window (starting default 60 days, settable), the customer returns to the pool. The clock restarts only on a real conversation (connected call) or a call sale, never on dialling alone. Website or WhatsApp orders do not restart it.
- Early warning: at day 45 the agent and manager see a "will be released in 15 days" list. Manager can extend with a written reason.
- After release the same agent cannot take the customer back for 30 days; manager may reassign.
- If an agent leaves, their customers go to the pool and the manager reassigns them.
- WhatsApp protection: an owned customer is not sent a WhatsApp reorder message while the owner still has time to call. If the owner has not called a few days after the customer is due, the customer can move to the WhatsApp list.
- Tuning the window with data: after 2 to 3 months, measure days from assignment to call sale; set the window so it covers about 90% of call sales. Later consider per-customer windows based on each customer's own reorder gap (customers who buy every 90 days should not be released at 60).
- Manager screen: per agent, owned customers, untouched count, call conversion, return rate, customers about to be released, release history.
- Learning: compare agent-chosen calls with system-suggested calls (conversion, value, returns). Where agent judgment beats the model, give agents more "my picks" room and learn from their picks; where the model beats agents, show the evidence.

## 7B. Agent call workspace (decided 17 Oct)
Goal: make each call fast and keep the agent moving through the list without going back and forth.
- List screen: the agent's own customers only. Groups from top: callbacks due now, carried forward, owned customers due, the rest of today's list. A "Start calling" button begins at the top. A search box finds any customer by phone to log a call for someone not on the list.
- Clicking a customer (or Start calling) opens a popup over the list. A close button (X) in the top-right corner closes it and returns to the list, with progress updated.
- Popup top: name; phone number shown large, ONE CLICK COPIES it (agents dial from the etaps dialer); a one-line reason this customer is on today's list (for example "usually reorders every 28 days, last order 31 days ago"); warning badges (returned order, complaint, pending sale, owned by another agent, and so on).
- Popup body: all orders from every channel (date, items, amount, delivered/returned/cancelled, call/website/WhatsApp); all previous calls (outcome, notes, which agent); WhatsApp messages sent and what followed; notes; suggested product and a one-click "same as last order" to prefill the sale items; best time to call (7D).
- Disposition: large outcome buttons instead of a dropdown, number-key shortcuts, Enter to save. Conditional fields: Follow Up (quick buttons: tomorrow, 2 days, 5 days, pick a date, plus optional preferred call time); Ordered / Converted (items and the date the order will be punched); Not Interested (reason); Complaint (required note). Optional notes field and call duration.
- After saving, the popup automatically opens the NEXT customer: the first customer from the top of the current list who has not been handled, even if the agent had opened a random customer. If the agent opens customer #57 from the middle, after the outcome the popup goes to the top-most unhandled customer, not #58.
- Skip for now (decided 17 Oct): the customer is not disposed and moves down to their next good time window (or to the end of the list if none). A skipped customer does not come back to the top immediately.
- Undo: the agent can undo the last disposition within about 2 minutes; it is written to the audit log.
- Safety check: when a customer is opened, the system re-checks eligibility. If the customer became ineligible since the list was made (new order, pending sale, Stop list), the popup says so and moves to the next one.
- Drafts: if the agent closes the popup mid-call, notes and chosen items are saved as a draft.
- Progress bar always visible: claimed sales against PKR 100k, calls done, calls left. Callback reminders appear when a scheduled callback is due.
- Order of the list is decided by the SYSTEM (not agents, not manually by the manager): callbacks due now, then customers whose best calling time is now (7D) ranked by expected value, then carried forward and owned customers due, then the rest; in the last working hour everything still uncalled is offered regardless of time window. The list is re-sorted only when the time block changes (or the agent presses refresh), so customers do not jump around while the agent works.
- Agents see only their own customers; no export; they can copy one number at a time but not the list.

## 7C. Duty hours and calendar (decided 17 Oct, updated v6.1)
- AGENTS, default: calling hours 9:00 to 18:00 (Asia/Karachi), Monday to Saturday; Sunday is off for agents.
- WHATSAPP OPERATOR, default: works every day INCLUDING Sunday (decided 17 Oct). Hours are not fixed yet; the manager sets them. The operator has their OWN shift, days off and holiday calendar, separate from the agents' calendar.
- The MANAGER can change all of this in Settings: start and end time per day, days off, public holidays/special closures (dates), and a per-person override for any agent or the WhatsApp operator (a short shift, a leave day, a day off). Changes are audit-logged.
- Agent side: everything follows the agent calendar. Daily lists and targets are made only for working days (Monday's list includes what accumulated over Sunday); "retry tomorrow" and "pause N days" land on the next working day; a callback set for a day off or after closing is moved to the next working time with a visible notice; callback reminders and the time windows used for learning stay inside duty hours; agents on leave or off duty get no list.
- WhatsApp side: the WhatsApp daily file is generated for every day the operator works, including Sunday, and not on the operator's day off (the manager decides what happens to that day's customers: they roll to the next working day). The operator's shift hours also set the allowed sending window shown on their dashboard.
- Sunday interaction: on Sunday no agent has a list, so the rule "a customer in an agent's list today is not messaged" has no list to check. All other protections stay in force on Sunday: Stop list, pending sale, recent order, recently called, owned-customer protection (7A), a callback scheduled for Monday, and the control group. A customer an owner agent is due to call on Monday is not messaged on Sunday unless the owner's overdue rule in 7A applies.
- If a customer prefers a time outside duty hours (for example 7 pm), the system flags it to the manager, who may decide to extend hours for an agent or a pilot group; the system never calls outside the configured hours.

## 7D. Learning the best time to call (decided 17 Oct)
Purpose: raise the share of calls where the customer actually picks up and can talk, by calling each customer when they are most likely to be reachable.
- What is recorded for every call: date, time of day, day of week, agent, and result at three levels: connected (spoke to the customer), picked up but busy, no answer. Etaps history (which has call date, time and agent) is mapped the same way (Answered = connected; Busy = picked up but busy; Not Answer and Cancel = no answer).
- Time windows: duty hours are divided into windows (default about 1.5 to 2 hours each; setting). The system learns the connect rate per window.
- Groups it learns from: (1) the customer's OWN history first, once there are enough calls (default about 4); (2) otherwise similar customers: by city and by area (the manager keeps an editable keyword list for areas such as DHA, Clifton, Gulshan, matched in the address text), by customer behaviour (how they have been reached before) and by day of week. The system does NOT guess people's job or gender from names or addresses; it only learns patterns from call results. Labels like "office-going" or "home-based" are shown only as descriptions of observed behaviour, not as assumptions.
- Exploration: because calls only happen in duty hours and most customers will have few calls at first, a small share of calls (starting about 20%, shrinking as confidence grows) is placed in other windows on purpose to learn. Customers with too little data get a neutral default.
- Customer-stated preference beats learning: a preferred time recorded on a Follow Up is honoured first (inside duty hours).
- How it changes the work: each customer gets a "best window" and the agent's list orders by (chance of connecting now) x (expected value). A skipped customer goes to their next good window. After a No Answer the retry is placed in a different window; after Busy, later the same day or the next working day. Hard eligibility rules (section 7) are never changed by timing. Nobody is left uncalled just because their best window never came: the last working hour offers everyone remaining.
- Manager screen: connect rate by hour, by day of week, by area group and by agent, plus the effect (connect rate of time-matched calls versus the exploration calls) so the benefit is measured, not assumed.
- Limits to expect: no evening learning if calls stay inside 9 to 6; very few calls per customer at first means group patterns carry most of the weight early on; the etaps history gives a head start but its quality should be checked on import (for example duplicate or missing times).
- Later, the same idea can learn the best hour to SEND WhatsApp messages (read and reply rates by hour).

## 8. Roles
Owner (everything, including the owner-only cost settings: gross margin, agent monthly cost, overtime rate, and the cost-benefit view in 6A); Manager (all agents, assign, bulk-assign owned-customer lists, extend or release ownership, top up, reassign, upload reports, map etaps usernames to people and roles, review sales, manage and download the Stop list, change disposition-rule settings, change duty hours/days off/holidays for agents AND the WhatsApp operator, edit the area keyword list, see the Capacity card with the PKR value of unserved customers but no cost figures, export the HR evidence report); Agent (own list only, no export, can add to but not remove from the Stop list, uses the call workspace); WhatsApp operator (WhatsApp dashboard and daily file only). Permissions enforced on the server. Audit log for assignments, downloads, Stop-list moves, username mapping, calendar and settings changes.

## 9. WhatsApp
Daily "due for reorder" list (made on the operator's working days, including Sundays); operator dashboard (sent, orders within 7 days, conversion, revenue); 10% control group not messaged; opt-out list; WhatsApp credit if an order from the same phone follows within 7 days. Owned customers follow the protection rule in 7A. Stop-list customers are never included. The lower-value tail that is not worth a call is routed here (6A). Later: campaign report from etaps (delivered/read/replied/stop) and best hour to send.
- Bulk-sender file format: NOT KNOWN yet (17 Oct). The format is decided when etaps' bulk sender sample/report is available. Until then the daily file is built with a configurable column layout (phone, name, template/message fields, customer ID for tracking) so only the layout changes once the real format is known. The WhatsApp module is step 6 of the build order, so this does not block steps 1 to 5.

## 10. Intelligence (nightly statistics, no LLM for daily decisions)
Record every contact and outcome; estimate chance of ordering per customer and channel; rank by expected value; best time to call (7D); capacity planning (6A); control group and tests; retrain nightly. Stage 1 collect data (including call time stamps from day one); stage 2 timing buckets; stage 3 prediction model after enough data. LLM only for message wording, summarising agent notes and weekly reports. No promised percentage; measured against the control group and cost per order from ads. Discounts: system suggests, manager approves.

## 11. Go-live
Finish and test on sample data; create clean production database; import in order: full order history (weekly layout, 6 to 12 months), old call logs (mapped as in 5.2, keeping call date, time and agent), 30-day status refresh; manager uploads each agent's regular-customer list (7A); manager maps etaps usernames; manager confirms duty hours, days off and holidays for agents and for the WhatsApp operator; owner enters margin and cost settings (6A); hand-check a sample against etaps; real users with strong passwords (README demo passwords must not be used); train the team; confirm the owner controls the GitHub repo and Railway project.

## 12. Open items
- Etaps bulk-sender file format (deferred until the report is available; blocks only the final WhatsApp file layout, step 6).
- WhatsApp operator's actual shift hours (the manager sets them in Settings; no fixed value needed to build).
- Verify against the first real files: same-day cancellations appear in the daily report; older cancellations appear only in the weekly report; the etaps call-log export (date, time, agent, disposition, duration) and its quality.
- Product list (code, variant, name, size, price); one-time history exports (orders and call logs).
- Average order value and how many orders ads bring (to measure savings).
- Owner's numbers for 6A: gross margin on orders, agent monthly cost, overtime rate (entered by the owner in Settings before capacity cost-benefit is used).
- Commission rates/details and how agents want the daily list to behave when the target is reached early.
- Agents' regular-customer lists (written out by each agent, checked by the manager) before go-live; confirm the starting ownership window (60 days) and extension rules.
- Starting area keyword list (DHA, Clifton, and so on) and the public holiday list for the manager's calendar.

## 13. Build order
1. Order ledger and daily/weekly upload (shared pipeline, manual page, disabled secure receive address); store every call with its time stamp from the start 2. Pending sales and unconfirmed list 3. Eligibility rules (tested), Stop list and explanation page 4. Four roles, manager tools (username mapping, duty hours and calendar for agents and WhatsApp operator, basic capacity card), owned-customer bulk upload and release rules, value-target lists, disposition-rule settings, owner-only cost settings, agent call workspace (7B) 5. Call history import 6. WhatsApp module 7. Email intake settings and guide 8. Learning (ordering, best time to call, value-based capacity and forecast), after real data
