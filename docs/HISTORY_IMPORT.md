# T-HISTORY: running the history import on the live database

Written for the owner. This is the procedure for the real run. Nothing here is done by itself: every step that touches
the live database waits for your explicit "go" in that message (ground rules 1, 2 and 10).

## What is imported
- Orders from `grannis-orders.xlsx` and `orders-YYYY-MM-DD.csv` (and the files for 27 Oct and 10-11 Nov that come later).
- Calls from `grannis-call_recordings.xlsx` and the newest `Call Recording Report` file.
- Nothing existing is deleted or overwritten. Older orders without an invoice number get their invoice number written onto
  the same row when they match; everything else is added.

## Before the live run (all must be true)
1. The full rehearsal on a fresh restore of the latest backup has been run and you approved its report.
2. You approved the near-match rule (older orders that differ by 1-2 days or by up to Rs 250).
3. You confirmed every agent name on the "Call agent names" screen.
4. The release containing this feature is already live (the new tables exist). That is a normal release with its own gate.
5. It is outside calling hours (after the agents finish), so nobody is working while the totals are recalculated.

## The run, step by step
1. **Fresh backup, just before.** Follow `docs/BACKUP.md`. The backup must be made today, after the agents finished, and
   copied to two devices. The import will not start without the backup's `.manifest.json` (it checks the date is within the
   last 3 hours and that the row counts are close to the live ones).
2. **Temporary public access.** In Railway, switch on the database's public TCP access (the `proxy.rlwy.net` address). Note the
   host name. Paste the database URL only into the hidden prompt of your own PowerShell window (the same way as the backup).
   The script never prints it; I never see it.
3. **Mandatory dry run against live.** `npx tsx scripts/history-import.ts plan --stage-dir <folder> --expect-host <host>` (exact lines: `docs/LIVE_RUN_TONIGHT.md`)
   - Reads the live database, writes nothing.
   - Shows the same report as the rehearsal (orders to create, adopt, hold; customers to create; calls; due-per-week).
   - Writes a **dry-run receipt** (a small file): the file fingerprints, the plan fingerprint, the live host, the migration
     state, the time.
4. **You read the report.** If it is not what the rehearsal showed, we stop.
5. **Apply, with a typed confirmation.** `npx tsx scripts/history-import.ts orders` (then `near`, `calls`, `credit`) with `--stage-dir <folder> --expect-host <host> --receipt <file>
   --backup-manifest <file> --confirm "IMPORT <host> <receipt-id>"`. The database address is read from `HISTORY_DATABASE_URL`, set only in your PowerShell window.
   The script refuses unless ALL of these hold:
   - the host in the database URL is exactly the `--expect-host` you typed;
   - the confirmation text matches the host and the receipt id exactly;
   - the receipt is less than 24 hours old and was made from these same files against this same host;
   - the backup manifest is fresh (step 1);
   - every agent name is confirmed;
   - no other import is running.
6. **Chunk by chunk, with progress and resume.** One calendar month at a time, one database transaction per month. The screen
   shows the month, rows read, created, adopted, held and the running time. Each month is recorded as done only when its
   transaction commits.
   - If the laptop sleeps, the connection drops or anything fails, the month in progress is rolled back as a whole.
   - **Resume** = run the same apply command again. Months already done are skipped; the failed month starts over. Running it
     twice never creates a second copy (orders are keyed by invoice number, calls by their duplicate key).
7. **After.** The script prints the totals and the checks (counts match the dry-run receipt; customer totals recalculated; no
   duplicate invoice numbers). Then: switch off the public access in Railway, close the PowerShell window, delete the local
   copies of the files you do not need.
8. **If something is wrong:** do not run anything else. The way back is the backup from step 1 (restore on a test database
   first, as in `docs/BACKUP.md`). Every row the import created carries its month's `historyChunkId`, so exactly what was added
   can be listed; removing it would be a separate script that I show you and you approve.

## Later files (27 Oct, 10-11 Nov, and any overlap)
- You give each order file its export date (`--orders file@2026-11-11` on the stage command). An order that is in an earlier file is matched by its
  invoice number: unchanged rows are skipped; a changed status is applied only if this export is newer than the one that
  last set it (an older export never overwrites a newer status).
- Calls overlap the same way: an already imported call is skipped.
- Re-running the same file changes nothing.

## What is never done
No delete, reset, truncate or seed. No `db push`. No run against a database whose host was not typed by you. No secret is
printed, logged or committed. No step runs against live unless you have said so in that message.
