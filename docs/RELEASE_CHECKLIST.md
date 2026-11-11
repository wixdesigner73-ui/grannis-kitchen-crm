# Release and production-run checklist (T-TEAM, T-CORRECT, T-AGENT, T-HISTORY)

Written for the owner. Tick each line yourself. Nothing here is done by Claude on the live system: Claude never connects to
Railway, never runs a migration or a deploy against it, and never sees the database address (ground rules 1, 2 and 10).
Where a step says "ask Claude", Claude prepares and checks files on the test computer only.

What this release contains (all additive, every new screen is behind its own switch or is read-only):
- Migrations that are NOT on the live database yet, in this order: `20261110100000_call_correction`,
  `20261111100000_assignment_skip`, `20261112100000_history_import`. (Check the list on the day with
  `prisma migrate status` against the restored backup; the last live backup already had everything older.)
- Screens: Call Activity corrections, the agent workspace (WORKSPACE_MODE, off), Team Analytics fix, the sticky menu and
  headings for all roles, "Call agent names", and the daily upload accepting the real etaps CSV (only while LEDGER_MODE is on).
- No switch is turned on by the release. After it, the live agent works exactly as before.

## Part A. Before the release (the gate, docs/PLAN.md 13.2)
- [ ] A1. The agent has finished for the day. Make a **fresh backup** (`docs/BACKUP.md`), today's date.
- [ ] A2. Copy the `.dump` and `.sha256` to a **second device**; both SHA-256 values are identical.
- [ ] A3. The backup is kept outside the project, on an encrypted disk.
- [ ] A4. **Restore test** on this PC into a new local database (ask Claude to do it): `pg_restore` finishes without errors,
      row counts equal the `.manifest.json`, the app starts on it, Owner login and an agent login work, a call can be logged.
- [ ] A5. **Migration rehearsal:** the three new migrations are applied to that restored copy; before and after row counts of
      every existing table are identical; only the new tables and columns are different.
- [ ] A6. **Code comparison** (PLAN 13.5): what runs on Railway is known and every difference is in the release or consciously left out.
- [ ] A7. Full tests, typecheck, lint and build are green on the release commit (Claude shows the output). The release
      commit is on `feature/reorder-engine`; nothing is merged to `main` unless you say so.
- [ ] A8. You have tested on the local copy (http://localhost:3000): names screen, daily upload, workspace, Team Analytics.

## Part B. The release (your laptop with the Railway CLI, outside working hours)
- [ ] B1. Deploy the release commit with the Railway CLI. The app starts with `prisma migrate deploy`, which adds the three migrations.
- [ ] B2. Smoke test (5 minutes): `/login` opens; Owner login works; the agent's queue opens and looks the same as yesterday
      (WORKSPACE_MODE is off); logging a call works; Team Analytics opens and its table fits your screen; Settings opens.
- [ ] B3. Check Railway logs: no migration error, no repeated errors.
- [ ] B4. **If anything is wrong:** redeploy the previous snapshot (the schema only grew, the old code still runs) and tell Claude;
      do not try to fix the live database by hand.

## Part C. The switches, one decision at a time (Settings, section "Switches (Owner only)")
Each switch can be turned off again. Do them on different days, in this order, and look at the result before the next one.
- [ ] C1. **History import (not a switch, Part D).** Do it BEFORE LEDGER_MODE: otherwise customers' totals change before their real orders are loaded.
- [ ] C2. **LEDGER_MODE.** Turns on the Uploads screens and the new customer totals. Check: the Uploads page opens; the dry-run list of
      customers whose totals change (T-backfill) was read by you first.
- [ ] C3. **First daily upload** of the real etaps CSV (Part E). Check the preview before saving.
- [ ] C4. **RULES_MODE** (new disposition rules, Stop list) then **PENDING_SALES_MODE** (T10, not built yet), **LISTS_MODE**, **WHATSAPP_MODE**,
      **CARRY_FORWARD_MODE** as their own tasks allow. Not part of this release's checklist.
- [ ] C5. **WORKSPACE_MODE** (the agent popup). Turn it on while one agent is working and you are watching; turn it off if anything is confusing.

## Part D. The history import on the live database (docs/HISTORY_IMPORT.md has the commands)
- [ ] D1. Released (Part B) and the Call agent names screen shows the names (Claude scanned them; you confirmed every one).
- [ ] D2. The rehearsal report was approved by you (done on a restore of the 10 Nov backup; repeat on the day's backup).
- [ ] D3. Outside calling hours. **New backup just before** (Part A1 and A2 again) and its `.manifest.json` ready.
- [ ] D4. Temporary public access to the Railway database switched on; the URL is pasted only into your own PowerShell hidden prompt.
- [ ] D5. **Dry run against live** (mandatory): reads, writes nothing, creates the dry-run receipt. You read the report.
- [ ] D6. **Apply** with the typed confirmation `IMPORT <host> <receipt-id>`. It refuses unless the host, receipt, files, backup and agent names all check.
- [ ] D7. Watch the month-by-month progress. If it stops, run the same command again: finished months are skipped.
- [ ] D8. After: counts match the receipt; no duplicate invoice numbers; Owner and agent logins still work; the agent's queue is unchanged.
- [ ] D9. **Public access switched off in Railway.** PowerShell window closed. Files you no longer need deleted.
- [ ] D10. If the result is wrong: stop, do not run anything else, restore the backup on a test database first (BACKUP.md), tell Claude.

## Part E. The daily upload of the real etaps export (`orders-YYYY-MM-DD.csv`)
- [ ] E1. LEDGER_MODE is on (C2). Uploads > choose the CSV. The page says "etaps export layout"; the file has no Created By, so tick the confirmation.
- [ ] E2. Read the preview: rows left out (draft / merged / duplicate), orders to create, status changes, customers whose totals change, rows held.
- [ ] E3. Save. A second save of the same file says "already loaded" and changes nothing. A later file that overlaps adds only what is new
      and updates a status only when the export is newer.
- [ ] E4. The rules in force: a draft from the last 30 days pauses contact until 14 days after the draft's own date (not a sale);
      a manual invoice (YYYY/N) counts as a sale with channel unknown and credits nobody; a website invoice (#) is a website order;
      an order still shipped or open after 45 days is treated as old (Settings > "Stale in-progress order after").

## Always true
Nothing is deleted, reset, truncated or overwritten. The agent sales (source SEED) are untouched. No secret is printed. No push, merge or deploy
happens unless you say so in that message.
