// T-SCHEDULE: the whole job of the Railway "scheduler" service. Railway starts it on its cron schedule (every 10 minutes); it calls the
// CRM once and exits. Exit code 0 = the call worked (the CRM decides whether to do anything), 1 = it did not, so Railway shows the run as failed.
// Needs two variables on that service: APP_BASE_URL (for example https://your-app.up.railway.app) and CRON_SECRET (the same value as on the
// web service). Neither is ever printed. No packages: it uses Node's built-in fetch.

const base = (process.env.APP_BASE_URL || "").trim().replace(/\/+$/, "");
const secret = process.env.CRON_SECRET || "";

if (!base || !/^https?:\/\//.test(base)) {
  console.error("scheduler: APP_BASE_URL is not set (it must start with https://)");
  process.exit(1);
}
if (secret.length < 32) {
  console.error("scheduler: CRON_SECRET is not set or is shorter than 32 characters");
  process.exit(1);
}

try {
  const res = await fetch(`${base}/api/cron/daily-assignment`, {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(110_000),
  });
  let body = "";
  try {
    body = JSON.stringify(await res.json());
  } catch {
    body = "(no JSON body)";
  }
  console.log(`scheduler: ${res.status} ${body}`);
  process.exit(res.ok ? 0 : 1);
} catch (error) {
  console.error(`scheduler: the call failed (${error instanceof Error ? error.name : "error"})`);
  process.exit(1);
}
