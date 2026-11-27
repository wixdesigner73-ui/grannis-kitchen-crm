import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { assignmentBanner, shortWhen } from "@/lib/assign/labels";

const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");

describe("dashboard banner with the scheduler", () => {
  const quiet = { workingDay: true, runToday: true, agentsWithoutNumbers: [] as string[] };

  it("is unchanged for screens that know nothing about the scheduler", () => {
    expect(assignmentBanner({ workingDay: true, runToday: false, agentsWithoutNumbers: [] })).toMatchObject({ kind: "NOT_RUN", tone: "amber" });
    expect(assignmentBanner({ workingDay: true, runToday: true, agentsWithoutNumbers: ["Hadia"] })).toMatchObject({ kind: "MISSING_AGENTS", tone: "amber" });
    expect(assignmentBanner(quiet)).toBeNull();
    expect(assignmentBanner({ workingDay: false, runToday: false, agentsWithoutNumbers: [] })).toBeNull();
  });

  it("a failed automatic run is red with ONE plain sentence; the technical message is only in the details", () => {
    const b = assignmentBanner({ ...quiet, failure: { when: "08:40", message: "Invalid prisma.dailyAssignment.findMany() invocation: connection reset" } });
    expect(b).toMatchObject({ kind: "FAILED", tone: "red", text: "Automatic assignment failed at 08:40. Press Run now." });
    expect(b!.text).not.toMatch(/prisma|connection|invocation/i);
    expect(b!.details).toContain("connection reset");
    expect(b!.details).toContain("every 10 minutes");
  });

  it("a failure from an earlier day names the day", () => {
    expect(assignmentBanner({ ...quiet, failure: { when: "25 Nov, 08:40", message: "" } })!.text).toBe("Automatic assignment failed at 25 Nov, 08:40. Press Run now.");
  });

  it("an empty technical message still gives a details line", () => {
    expect(assignmentBanner({ ...quiet, failure: { when: "08:40", message: "  " } })!.details).toContain("none was recorded");
  });

  it("a failure shows even on a day off, until the next good run", () => {
    expect(assignmentBanner({ workingDay: false, runToday: false, agentsWithoutNumbers: [], failure: { when: "x", message: "" } })).toMatchObject({ kind: "FAILED" });
  });

  it("not run: amber normally, red once the automatic run is overdue (plain sentence, advice in the details)", () => {
    const notRun = { workingDay: true, runToday: false, agentsWithoutNumbers: [] as string[] };
    expect(assignmentBanner({ ...notRun, autoMode: true, overdue: false, runTime: "08:30" })).toMatchObject({ kind: "NOT_RUN", tone: "amber" });
    expect(assignmentBanner({ ...notRun, autoMode: false, overdue: true, runTime: "08:30" })).toMatchObject({ kind: "NOT_RUN", tone: "amber" });
    const red = assignmentBanner({ ...notRun, autoMode: true, overdue: true, runTime: "08:30" });
    expect(red).toMatchObject({ kind: "NOT_RUN", tone: "red", text: "The automatic assignment did not run at 08:30. Press Run now." });
    expect(red!.details).toContain("Railway");
  });

  it("a failure wins over every other message", () => {
    expect(assignmentBanner({ workingDay: true, runToday: false, agentsWithoutNumbers: ["A"], autoMode: true, overdue: true, failure: { when: "x", message: "" } })?.kind).toBe("FAILED");
  });
});

describe("shortWhen", () => {
  // 2026-11-26 08:40 Karachi = 03:40 UTC
  const at = new Date("2026-11-26T03:40:00Z");
  it("shows only the time for today (Karachi)", () => {
    expect(shortWhen(at, new Date("2026-11-26T10:00:00Z"))).toBe("08:40");
  });
  it("shows the day for an earlier day", () => {
    expect(shortWhen(at, new Date("2026-11-27T10:00:00Z"))).toBe("26 Nov, 08:40");
  });
  it("uses the Karachi day, not the UTC day (00:30 Karachi is still the previous UTC day)", () => {
    const early = new Date("2026-11-25T19:30:00Z"); // 26 Nov 00:30 Karachi
    expect(shortWhen(early, new Date("2026-11-26T03:00:00Z"))).toBe("00:30");
  });
});

describe("the scheduler endpoint", () => {
  const route = read("src/app/api/cron/daily-assignment/route.ts");

  it("checks the secret before it touches the database or runs anything", () => {
    const check = route.indexOf("isAuthorizedCron(");
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(route.indexOf("runScheduled(prisma"));
    expect(route).toContain("status: 401");
  });
  it("answers POST only (no GET handler that could run it from a link)", () => {
    expect(route).toMatch(/export async function POST/);
    expect(route).not.toMatch(/export async function (GET|PUT|PATCH|DELETE)/);
  });
  it("never puts the secret or the error text in the response or in a log", () => {
    expect(route).not.toMatch(/console\./);
    expect(route).not.toMatch(/CRON_SECRET\s*[,)]\s*[^,)]*json/);
    expect(route).not.toContain("outcome.message");
  });
  it("the secret comes from the environment only", () => {
    expect(route).toContain("process.env.CRON_SECRET");
    expect(read("scripts/cron-ping.mjs")).toContain("process.env.CRON_SECRET");
    expect(read("scripts/cron-ping.mjs")).not.toMatch(/console\.(log|error)\([^)]*secret/);
  });
});

describe("the scheduled run", () => {
  const run = read("src/lib/schedule/run-db.ts");
  it("takes a database lock and decides inside the transaction, so two overlapping calls cannot both run", () => {
    expect(run).toContain("pg_advisory_xact_lock");
    expect(run.indexOf("pg_advisory_xact_lock")).toBeLessThan(run.indexOf("decideScheduledRun("));
  });
  it("writes the same RUN_DAILY_ASSIGNMENT entry as the button, with no actor, and a failure entry otherwise", () => {
    expect(run).toContain('action: "RUN_DAILY_ASSIGNMENT"');
    expect(run).toContain("actorId: null");
    expect(run).toContain('action: "AUTO_ASSIGNMENT_FAILED"');
  });
  it("stores the error as one tidy line (collapses whitespace, not the letter s)", () => {
    expect(run).toContain(".replace(/\\s+/g, \" \")");
    expect(run).not.toContain(".replace(/s+/g");
  });
  it("uses the same core as the button (carry-forward check, then the engine)", () => {
    expect(run).toContain("runDailyCore(tx, now, null)");
    expect(read("src/lib/actions/assignment.ts")).toContain("runDailyCore(tx, now, session.user.id)");
  });
});

describe("the banner and the holiday screen are for the Owner and Manager only", () => {
  it("the dashboard loads the banner only for assignments.view", () => {
    expect(read("src/app/admin/page.tsx")).toMatch(/can\(session\.user\.effectiveRole, "assignments\.view"\)\s*\?\s*await bannerFor/);
  });
  it("the holiday actions check calendar.edit on the server, and only touch the agents' calendar", () => {
    const actions = read("src/lib/actions/agent-holidays.ts");
    for (const fn of ["addAgentHoliday", "removeAgentHoliday"]) {
      expect(actions.slice(actions.indexOf(`export async function ${fn}(`)).slice(0, 200), fn).toContain('requirePermission("calendar.edit")');
    }
    expect(actions).toContain('scope: "AGENTS"');
    expect(actions).not.toContain('scope: "WHATSAPP"');
    expect(actions).toMatch(/row\.scope !== "AGENTS" \|\| row\.userId/); // never removes the operator's or one person's entry
  });
});
