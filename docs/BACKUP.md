# How to make a safe backup of the CRM database

Written for the owner (no technical knowledge needed). The backup script is `scripts/backup-db.ps1`.

## What this does, in plain words
It takes a complete copy of the CRM database (customers, orders, calls, users, settings) and saves it as one file. It then checks the file can be read back, and writes a "fingerprint" file so you can prove two copies are identical.

It **only reads** the database. It cannot change or delete anything in it.

## Rules to remember
1. **Never paste the database address (URL) into a chat, an email, a file or a screenshot.** The script asks for it in a way that exists only in your PowerShell window. The script never prints it, and nobody (including Claude) needs to see it.
2. **The backup file contains your customers' phone numbers and addresses.** Keep it on an encrypted drive (for example Windows BitLocker), never in a shared or public cloud folder, never by email.
3. **A release to Railway is not allowed without a fresh backup on two devices** (see `docs/PLAN.md`, section 13.2). "Fresh" means made today, after the agent finished work.

## One-time setup (on the laptop that has the Railway CLI)
1. Install the PostgreSQL command-line tools. They come with PostgreSQL itself (installer from postgresql.org/download/windows; you can untick everything except "Command Line Tools"). Choose the **same major version as Railway's database, or newer** (Railway shows the version in the database settings). The script stops with a clear message if your version is too old.
2. Add PostgreSQL's `bin` folder to the Windows PATH, usually `C:\Program Files\PostgreSQL\17\bin` (replace 17 with your version). Close and reopen PowerShell. Check: type `pg_dump --version`; it should print a version number.
3. Create a folder for backups that is **not inside the project**, for example `D:\GK-backups`.

## Making a backup (every time)
1. Open **PowerShell** (not inside the project folder is fine).
2. Type this, then press Enter. A hidden prompt appears: paste the database URL (you will not see it as you paste), press Enter.
   ```
   $s = Read-Host "Paste the database URL (hidden)" -AsSecureString
   $env:BACKUP_DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
   ```
   This keeps the URL only in this window. Closing the window forgets it.
3. Run the script. Replace the two values: `-ExpectedHost` is the database **host name** you expect (the part after `@` and before `:`, as shown in Railway, for example `something.proxy.rlwy.net`; for your own PC it is `localhost`), and `-OutDir` is your backup folder.
   ```
   powershell -ExecutionPolicy Bypass -File "C:\path\to\GK CRM\scripts\backup-db.ps1" -ExpectedHost something.proxy.rlwy.net -OutDir D:\GK-backups
   ```
   If the host in the URL is **not** the one you typed, the script stops immediately and does nothing. That is the safety check against using the wrong database.
4. Wait. When it finishes it shows a green **BACKUP OK AND VERIFIED** message. If you see a red message, read it: nothing was changed, and the section "If something goes wrong" below explains the common ones.
5. Forget the URL: close the PowerShell window (or type `Remove-Item Env:BACKUP_DATABASE_URL`).

## What you get (in your backup folder)
| File | What it is |
|---|---|
| `gk-crm_XXXXXXXX_20261101-183000Z.dump` | The backup itself. `XXXXXXXX` identifies which database it is (not secret). The time is UTC (Pakistan time minus 5 hours). |
| `...dump.sha256` | The fingerprint of the backup, used to compare copies. |
| `...dump.manifest.json` | Date, size, database version, and how many rows each key table had (used to check a restore). Contains no passwords or customer data. |
| `...dump.list.txt` | The table of contents the script used to check the backup is readable. |

If a file ends in `.FAILED`, the backup did not finish. Do not use it. Run again.

## Step 6: copy to a second device and compare
1. Copy the `.dump` and `.sha256` files to a second device (another laptop, or an external drive that is kept somewhere else).
2. On **each** device, in PowerShell, type (adjust the path):
   ```
   Get-FileHash "D:\GK-backups\gk-crm_XXXXXXXX_20261101-183000Z.dump" -Algorithm SHA256
   ```
   The long code it prints must be exactly the same on both devices, and the same as inside the `.sha256` file (open it with Notepad). If they differ, copy again.

## Step 7: test that the backup really restores
A backup is only proven when it has been restored. This is done on a **local test database on the development PC**, never on the live one; Claude will do it with you once PostgreSQL is installed there (steps are in `docs/PLAN.md`, section 13.4). A release is not allowed until that test has passed.

## If something goes wrong
| Message (short) | What to do |
|---|---|
| "environment variable ... is not set" | Repeat step 2 in the same PowerShell window you use for step 3. |
| "not the host you said you expect" | You pasted a different database's URL, or typed the host wrongly. Nothing was contacted. Check and try again. |
| "output folder is inside the project" | Choose a backup folder outside the project, for example `D:\GK-backups`. |
| "pg_dump, pg_restore and psql must all be installed" | Do the one-time setup (1 and 2 above). |
| "Your pg_dump is version X but the server is version Y" | Install the PostgreSQL command-line tools of version Y or newer. |
| "Could not connect" | Wrong or expired URL, no internet, or a firewall. Get the URL again from Railway (do not paste it anywhere except the hidden prompt). |
| "execution of scripts is disabled" | Use the `powershell -ExecutionPolicy Bypass -File ...` form shown in step 3. |

## For the record (technical details)
- The URL is read only from the environment variable `BACKUP_DATABASE_URL` (the name `DATABASE_URL` is refused on purpose). It is split inside the script; the password reaches `pg_dump` through a private environment setting, not on a command line.
- The script refuses an output folder inside the project or any git folder, never overwrites an existing file, and renames an unfinished dump to `.FAILED`.
- `*.dump` is not yet in `.gitignore` (that file was deliberately left unchanged); the script's own folder check is the protection until it is added.
