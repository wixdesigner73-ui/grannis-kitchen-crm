# Automatic daily assignment: what it is and how to set it up in Railway

**What it does.** Every working day (Monday to Saturday, Karachi) at the time you choose in Settings (default **08:30**), the CRM runs the daily assignment by itself: first the carry-forward check (when that switch is ON), then it tops up every active, on-duty agent to the daily target. It is the same thing as pressing **Run now**. It only tops up, so running it twice changes nothing the second time.

**How it works.** Railway has a tiny "scheduler" service that wakes up every 10 minutes and calls the CRM once. The CRM decides whether to do anything: it acts only if the switch is ON, today is a working day, the run time has passed and nothing has run today. If a run fails, the next call (10 minutes later) tries again. You never need to change Railway when you change the time; you change it in the CRM.

**Safety.**
- The call is protected by a secret (`CRON_SECRET`) that lives **only in Railway variables**. It is never in the code, in `.env` files in the repository, in logs or in this chat.
- A wrong or missing secret gets a bare "401" and nothing happens.
- With the **Automatic daily assignment switch OFF** (the default) the CRM ignores the scheduler completely. Pressing **Run now** works either way.
- Every automatic run is written to the audit log (no person as actor; the entry says `source: SCHEDULE`). A failure is written as `AUTO_ASSIGNMENT_FAILED` and shows a **red banner** on the dashboard (Owner and Manager) until the next good run. There is no email.

---

## Setup, step by step (about 10 minutes)

### 1. Make the secret (on your PC, in PowerShell). It is copied, not shown.
Paste this as one line, press Enter, and nothing is printed; the secret is now on your clipboard:

```
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); (($b | ForEach-Object { $_.ToString("x2") }) -join "") | Set-Clipboard
```

Do not paste it anywhere except the two Railway places below. If you press Ctrl+V somewhere by mistake, run the line again to make a new one and use only the new one.

### 2. Put it on the CRM (web) service
1. Railway → your project → the **web** service (the CRM) → **Variables** → **New Variable**.
2. Name: `CRON_SECRET`. Value: press Ctrl+V. Add. Railway redeploys the web service; wait until it is green.

### 3. Create the scheduler service
1. In the project: **+ New** → **Docker Image** → type `node:22-alpine` → add. Rename the service to `scheduler` (Settings → name).
2. **Variables** on the scheduler:
   - `CRON_SECRET` = Ctrl+V (the same value as on web).
   - `APP_BASE_URL` = the public address of the CRM, for example `https://your-crm.up.railway.app` (no slash at the end). You can copy it from the web service's Settings → Networking.
3. **Settings** of the scheduler:
   - **Custom Start Command** (paste exactly, one line):
     ```
     node -e "fetch(process.env.APP_BASE_URL+'/api/cron/daily-assignment',{method:'POST',headers:{Authorization:'Bearer '+process.env.CRON_SECRET},signal:AbortSignal.timeout(110000)}).then(async r=>{console.log(r.status,await r.text());process.exit(r.ok?0:1)}).catch(()=>{console.log('call failed');process.exit(1)})"
     ```
   - **Cron Schedule**: `*/10 * * * *` (every 10 minutes; Railway uses UTC and runs about on time, give or take a few minutes; that does not matter here because the CRM uses Karachi time itself).
   - Leave the healthcheck empty. If there is a restart policy, choose **Never**.
   - Do **not** set a "Config File" path on this service (the repository's `railway.json` is not for it).
4. Deploy it. Railway starts it at the next 10-minute mark.

### 4. Check that it talks to the CRM
Scheduler → **Deployments** → open the latest run → **Logs**. You should see one line like:

```
200 {"status":"skipped","reason":"SWITCH_OFF"}
```

That means: the call arrived and the CRM correctly did nothing because the switch is still OFF. Other lines and what they mean:

| Log line | Meaning | Fix |
|---|---|---|
| `401 {"error":"Unauthorized"}` | the secret on the scheduler is not the same as on web | paste the same value on both and redeploy both |
| `call failed` | wrong `APP_BASE_URL`, or the CRM is down | check the address, open it in a browser |
| `200 {"status":"skipped","reason":"TOO_EARLY"}` | switch is ON, it is before the run time | normal |
| `200 {"status":"skipped","reason":"ALREADY_RAN"}` | today's assignment already ran (by you or by the scheduler) | normal |
| `200 {"status":"ran","assigned":...}` | it just ran | normal |
| `500 {"status":"failed"}` | the run failed; the reason is on the CRM dashboard banner and in the audit log | see the red banner |

### 5. Turn it on in the CRM
1. CRM → **Business settings**: check **Automatic assignment time** (default 08:30) and change it if you want.
2. In the same screen, in the Switches, turn **Automatic daily assignment switch** ON.
3. Next working day, around the run time, the dashboard banner "assignment has not been run yet" should not appear, and **Daily Assignments** shows every agent's numbers.

### To stop it
Turn the switch OFF in the CRM. (You can leave Railway as it is.) To remove it completely, delete the `scheduler` service and the `CRON_SECRET` variable from web.

### To change the secret
Make a new one (step 1), update `CRON_SECRET` on **both** services, and let both redeploy.

---

## If the Docker image option does not work for you
Use the repository script instead (this builds the project, so it is slower to deploy):
1. **+ New** → **GitHub Repo** → this repository and the branch the CRM uses → name it `scheduler`.
2. Variables: the same two. Settings: Custom Start Command `node scripts/cron-ping.mjs`, Cron Schedule `*/10 * * * *`, no healthcheck, restart policy Never, no Config File path, and under Build a custom build command `true` so it does not rebuild the whole CRM.
3. Under Watch Paths put `scripts/cron-ping.mjs` so a normal CRM release does not redeploy it.

## Things to know
- **Days off:** only **Sunday** is a day off for it (the same rule as the dashboard banner). A public holiday is not known to it: on that day it would still run. Turn the switch OFF for a holiday, or tell me and I will connect it to the duty calendar.
- **Overlap:** Railway skips a run if the previous one is still going, but it is not a strict lock. The CRM takes its own database lock, so two overlapping calls can never run the assignment twice.
- **A late start is fine:** if Railway is down at 08:30, the first call after it recovers does the run (any time later the same day).
- **Failure banner stays until a good run**, whether the scheduler or a person's **Run now** makes it. It also turns red (not amber) when the automatic switch is ON and the run is more than 30 minutes late.
- **What I tested** (on a restored copy of the 25 Nov backup, never on live): wrong and missing secret refused; switch OFF, too early and already-ran do nothing; a forced failure gives 500, one log entry per hour, no error text in the response and a red banner; three simultaneous calls run exactly once; all 8 active on-duty agents received 100 numbers, 341 carried numbers were re-checked and returned to the pool in the same call, nobody inactive or off duty received numbers, no customer is open with two agents; a second call and the **Run now** button then change nothing.
