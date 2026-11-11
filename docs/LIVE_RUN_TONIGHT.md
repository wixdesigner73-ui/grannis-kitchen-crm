# Live run: sections A, B and D of docs/RELEASE_CHECKLIST.md, as PowerShell lines

Paste ONE line at a time, press Enter, read the answer, then the next line. Words in ANGLE BRACKETS are for you to replace.
Never paste the database address anywhere except a hidden prompt. Claude never sees it and never runs anything against the live site.
Stop at the first red message and tell Claude what it said (not the address).

Words you will need tonight (write them down first):
- `<HOST>` the database host name Railway shows for the public address (looks like `something.proxy.rlwy.net`; only the part after `@` and before `:`).
- `<LIVE-SITE>` the address of the live CRM in your browser.
- `<RELEASE-HASH>` the commit Claude gives you for tonight's release.
- `<SECOND-DRIVE>` the folder on the second device, for example `E:\GK-backups`.

------------------------------------------------------------------------------------------------------------------------

## A. Before the release (about 30 minutes)

**A1. The agent has finished for the day.** Then open PowerShell on the laptop that has the project and the PostgreSQL tools.

**A2. Take the backup.** (Railway: switch ON the database's public TCP access first and note `<HOST>`.)

```
Set-Location "C:\Users\Home\GK CRM"
```
```
$s = Read-Host "Paste the database URL (hidden)" -AsSecureString
```
```
$env:BACKUP_DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
```
```
powershell -ExecutionPolicy Bypass -File "C:\Users\Home\GK CRM\scripts\backup-db.ps1" -ExpectedHost <HOST> -OutDir C:\Users\Home\GK-backups
```
Wait for the green **BACKUP OK AND VERIFIED**. Then forget the address:
```
Remove-Item Env:BACKUP_DATABASE_URL
```

**A3. Copy it to a second device and compare.**
```
$b = (Get-ChildItem C:\Users\Home\GK-backups\*.dump | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
```
```
$b
```
(check that the file name has today's date)
```
Get-FileHash $b -Algorithm SHA256
```
```
Get-Content "$b.sha256"
```
(the two codes are the same)
```
Copy-Item "$b*" <SECOND-DRIVE>\
```
On the second device run `Get-FileHash` on the copied `.dump` file: the same code again. If any code differs, copy again.

**A4 and A5. Restore test and migration rehearsal: Claude does these on the test PC.** Send Claude: "Backup is `<the file name from $b>`, do A4 and A5." Claude restores it into a new local database, applies the three new migrations, and shows you the before and after row counts. Do not go on until Claude says they are identical.

**A6. Compare the live code with the release.** Write down the commit that is live now (the notes say `6c55ee1` on `main`; use the one you know is live).
```
git fetch origin
```
```
git log --oneline -1 origin/feature/reorder-engine
```
(this must show `<RELEASE-HASH>`)
```
git diff --stat <LIVE-COMMIT> origin/feature/reorder-engine | Select-Object -Last 1
```
Give Claude the last line; Claude lists what changed.

**A7.** Claude shows you the full test, typecheck, lint and build results for `<RELEASE-HASH>`. They must be green.
**A8.** You tested on http://localhost:3000 (done).

------------------------------------------------------------------------------------------------------------------------

## B. The release (your laptop with the Railway CLI)

```
Set-Location "<the project folder on the Railway-CLI laptop>"
```
```
git fetch origin
```
```
git switch --detach <RELEASE-HASH>
```
```
git status
```
(it must say "nothing to commit, working tree clean")
```
git log --oneline -1
```
(it must show `<RELEASE-HASH>`)
```
railway status
```
(check it names the CRM service and the production environment)
```
railway up
```
The app starts with `prisma migrate deploy`, which adds the three new migrations. Watch the logs:
```
railway logs
```

**Smoke test (5 minutes), in your browser:**
```
Start-Process "<LIVE-SITE>/api/health"
```
(it answers OK)
```
Start-Process "<LIVE-SITE>/login"
```
- Sign in as the Owner. Open Settings, Team Analytics (the table fits your screen) and **Call agent names** (new menu link, empty for now).
- Sign in as an agent in another browser window: My Queue looks the same as yesterday.
- Log one test call as that agent only if you normally do; otherwise skip.

**If anything is wrong:** go back to the code that was live and deploy it again (the database only gained tables, the old code still runs):
```
git switch --detach <LIVE-COMMIT>
```
```
railway up
```
Then tell Claude. Do not touch the database by hand.

------------------------------------------------------------------------------------------------------------------------

## D. The history import (same laptop as A2, Railway public access still ON)

**D1. Make sure the project is at the release commit.**
```
Set-Location "C:\Users\Home\GK CRM"
```
```
git fetch origin
```
```
git switch feature/reorder-engine
```
```
git pull
```
```
git log --oneline -1
```
(it must show `<RELEASE-HASH>`)
```
npm install
```

**D2. Read the four files into a private folder. This does NOT touch the database.** (Do this in a window where you have not pasted any database address.)
```
npx tsx scripts/history-import.ts stage --stage-dir "C:\Users\Home\GK-history-stage" --orders "C:\Users\Home\GK CRM\samples\history\grannis-orders.xlsx@2026-10-27" --orders "C:\Users\Home\GK CRM\samples\history\orders-2026-11-10 (1) (1).csv@2026-11-10" --calls "C:\Users\Home\GK CRM\samples\calls\grannis-call_recordings.xlsx" --calls "C:\Users\Home\GK CRM\samples\calls\Call Recording Report - granniskitchen - Etaps-Smart-E-commerce-Management (21) (1).xlsx"
```
It prints one line per file (rows, months, memory). If a file is refused it says why, with row numbers only.

**D3. Give the script the live address (only in this window).**
```
$s = Read-Host "Paste the database URL (hidden)" -AsSecureString
```
```
$env:HISTORY_DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
```
```
$h = "<HOST>"
```
```
$d = "C:\Users\Home\GK-history-stage"
```

If a later line fails with a message about SSL or a connection, copy the message (it never contains the address) to Claude.

**D4. Register the agent names on the live database** (only the names table; it asks the host first and refuses a wrong one before connecting).
```
npx tsx scripts/history-import.ts aliases --stage-dir $d --expect-host $h
```
It says `names found 22, new 22, still to confirm 22`.

**D5. Confirm the names ON THE LIVE SITE (you, in the browser).**
1. Open `<LIVE-SITE>/login`, sign in as the Owner (a Manager can do it too).
2. Click **Call agent names** in the menu. It says "22 of 22 names still to confirm".
3. For each row choose who it is, then press **Save** on that row (the counter goes down):
   - Your five current agents, with their Miss and Mr spellings already joined: **Laiba Abbas, Haris ijaz, Huma, Hadia Muzafer, Alishba Iftikhar** →
     "A current CRM agent", and pick the same person in the second box (Laiba, Haris, Huma, Hadia, Alishba).
   - **Shahzad yousaf** and the spelling **Shahzad Yosuf** → "A current CRM agent", the user Shahzad Yousaf (Manager) (if he is not one of your people, choose "A former agent").
   - **Etaps Admin, Dev Etaps, Ansa StoreManager, tayyba sarfraz manager** → "A system or admin account".
   - **Abdul Rehman, Abdul Rehman grannis_admin, Muzamil** → your decision: system account if they are admin logins, otherwise former agent.
   - Everyone else (Amama Afzaal, Tahira Fatima, Aqsa Waseem, Muhammad Hashir, Bisma Shahid, Sana Ashraf, Faizan, Binish) → "A former agent".
4. It must end with "Every name is confirmed." Nothing else on the site changes; the answers only label the old calls.

**D6. Dry run against live (mandatory; reads, writes nothing, makes the receipt).**
```
npx tsx scripts/history-import.ts plan --stage-dir $d --expect-host $h
```
It prints one line per month and the calls line, then:
`DRY RUN RECEIPT written to ...receipt.json`, `receipt id: <ID>` and `to apply, type exactly: IMPORT <host> <ID>`.
**Send Claude the screen text (no address in it).** Claude compares it with the rehearsal. Do not go on until Claude says it matches.

**D7. Fresh backup just before the import (it must be less than 3 hours old).** Repeat A2 and A3 now, then:
```
$m = (Get-ChildItem C:\Users\Home\GK-backups\*.manifest.json | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
```
```
$m
```
(today's date, just made)
```
$c = "IMPORT $h <ID>"
```
(use the exact phrase the dry run printed, with its `<ID>`)

**D8. Apply, step by step. Each line refuses by itself if anything does not check.**
```
npx tsx scripts/history-import.ts orders --stage-dir $d --expect-host $h --receipt "$d\receipt.json" --backup-manifest $m --confirm $c
```
One line per month (about 3 to 10 seconds each, 18 in all). If it stops or the laptop sleeps, **run the same line again**: finished months are skipped.
```
npx tsx scripts/history-import.ts near --stage-dir $d --expect-host $h --receipt "$d\receipt.json" --backup-manifest $m --confirm $c
```
```
npx tsx scripts/history-import.ts calls --stage-dir $d --expect-host $h --receipt "$d\receipt.json" --backup-manifest $m --confirm $c
```
```
npx tsx scripts/history-import.ts credit --stage-dir $d --expect-host $h --receipt "$d\receipt.json" --backup-manifest $m --confirm $c
```

**D9. Check the result (read only).**
```
npx tsx scripts/history-import.ts verify --stage-dir $d --expect-host $h
```
It must show: invoice numbers used twice = 0; agent sales (SEED) still there = the same number as before; every month APPLIED and none FAILED; names still to confirm = 0.
Send Claude the screen text; Claude compares the counts with the dry run.
Then in the browser: Owner login works, an agent's My Queue looks the same as before the import.

**D10. Close everything.**
```
Remove-Item Env:HISTORY_DATABASE_URL
```
```
Remove-Item -Recurse -Force "C:\Users\Home\GK-history-stage"
```
Then in Railway switch the database's **public access OFF**, and close the PowerShell window.

**If the result is wrong:** stop, run nothing else. The way back is the backup from D7: Claude restores it on a test database first (docs/BACKUP.md). Every row the import created carries its month's marker, so exactly what was added can be listed.
