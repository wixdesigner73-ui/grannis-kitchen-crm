// The three upload endpoints (/api/etaps/preview, /api/etaps/upload, /api/etaps/clear-old-files) share their
// gates here, in this order: same-origin request, signed-in user with the permission, LEDGER_MODE ON,
// size before reading the body. Every refusal is a plain JSON answer with a status code. Nothing is
// echoed back from the file except what the preview needs.

import { writeAudit } from "@/lib/audit";
import { hasPermission } from "@/lib/dal";
import { applyUpload } from "@/lib/etaps/apply-upload";
import { clearOldStoredFiles } from "@/lib/etaps/retention";
import { prepareUpload, type PrepareOutcome, type PreparedReady, type UploadInput } from "@/lib/etaps/prepare-upload";
import { can } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { isValidDateKey } from "@/lib/time";
import { getSetting, getSettings, isSwitchOn } from "@/lib/settings/store";
import { isSameOriginRequest } from "@/lib/request-origin";
import type { AppSession } from "@/lib/dal";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const MB = 1024 * 1024;

type Gate = { ok: true; session: AppSession; maxMb: number; maxRows: number } | { ok: false; response: Response };

async function gate(request: Request): Promise<Gate> {
  if (!isSameOriginRequest(request.headers)) return { ok: false, response: json({ error: "This request did not come from the CRM." }, 403) };
  const session = await hasPermission("reports.upload");
  if (!session) return { ok: false, response: json({ error: "Not allowed." }, 403) };
  // With the ledger switch OFF these endpoints do not exist as far as anyone can tell.
  if (!(await isSwitchOn("LEDGER_MODE", prisma))) return { ok: false, response: json({ error: "Not found." }, 404) };
  const settings = await getSettings(["UPLOAD_MAX_MB", "UPLOAD_MAX_ROWS"], prisma);
  return { ok: true, session, maxMb: settings.UPLOAD_MAX_MB as number, maxRows: settings.UPLOAD_MAX_ROWS as number };
}

type Parsed = { ok: true; input: UploadInput; planHash: string | null } | { ok: false; response: Response };

async function readForm(request: Request, g: Extract<Gate, { ok: true }>): Promise<Parsed> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(length) || length > (g.maxMb + 1) * MB) {
    return { ok: false, response: json({ error: `The file is larger than ${g.maxMb} MB.` }, 413) };
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return { ok: false, response: json({ error: "The upload could not be read." }, 400) };
  }
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, response: json({ error: "Choose a file." }, 400) };
  if (file.size > g.maxMb * MB) return { ok: false, response: json({ error: `The file is larger than ${g.maxMb} MB.` }, 413) };

  const kind = form.get("kind");
  if (kind !== "DAILY" && kind !== "WEEKLY") return { ok: false, response: json({ error: "Choose Daily or Weekly." }, 400) };
  const chosenRaw = String(form.get("chosenDay") ?? "").trim();
  if (chosenRaw !== "" && !isValidDateKey(chosenRaw)) return { ok: false, response: json({ error: "That day is not a valid date." }, 400) };
  const forceDay = String(form.get("forceDay") ?? "").trim();
  const forceReason = String(form.get("forceReason") ?? "").trim();
  const canForce = can(g.session.user.effectiveRole, "reports.forceWindow");

  const input: UploadInput = {
    bytes: new Uint8Array(await file.arrayBuffer()),
    filename: file.name.slice(0, 200),
    kind,
    chosenDay: chosenRaw === "" ? null : chosenRaw,
    uploadedAt: new Date(),
    confirmedEmpty: form.get("confirmedEmpty") === "1",
    createdByConfirmed: form.get("createdByConfirmed") === "1",
    forceAllowed: canForce,
    force: forceDay !== "" && isValidDateKey(forceDay) ? { day: forceDay, reason: forceReason } : null,
  };
  const planHash = String(form.get("planHash") ?? "").trim() || null;
  return { ok: true, input, planHash };
}

// What the manager needs to recognise an older order: who, when, how much.
function legacyView(outcome: PreparedReady, legacyOrderId: string) {
  const info = outcome.legacyInfoById.get(legacyOrderId);
  return info ? { customerName: info.name, phone: info.phone, total: info.total, orderDate: info.orderDate } : {};
}

function previewBody(outcome: PrepareOutcome) {
  if (outcome.status === "ALREADY_LOADED") {
    return { status: outcome.status, uploadId: outcome.uploadId, uploadedAt: outcome.uploadedAt, message: "This exact file was already loaded. Nothing will change." };
  }
  if (outcome.status !== "READY") {
    return { status: outcome.status, issues: outcome.issues.slice(0, 200), requires: outcome.requires, expectedDay: outcome.expectedDay, expectedWindow: outcome.expectedWindow, daysFound: outcome.daysFound };
  }
  const held = outcome.built.flatMap((b) => (b.kind === "HELD" ? [{ invoiceNo: b.row.invoiceNo, code: b.code, reason: b.reason, rowNumber: b.row.rowNumber }] : []));
  return {
    status: outcome.status,
    sha256: outcome.sha256,
    planHash: outcome.planHash,
    requires: outcome.requires,
    expectedDay: outcome.parse.expectedDay,
    expectedWindow: outcome.parse.expectedWindow ? { fromKey: outcome.parse.expectedWindow.fromKey, toKey: outcome.parse.expectedWindow.toKey } : null,
    daysFound: outcome.parse.window?.daysFound ?? [],
    forced: outcome.forced,
    issues: outcome.issues.slice(0, 200),
    issueCount: outcome.issues.length,
    summary: outcome.summary,
    impact: outcome.impact,
    newCustomers: outcome.newCustomerPhones.length,
    held: held.slice(0, 100),
    conflicts: outcome.plan.conflicts.slice(0, 100),
    adoption: {
      adopt: outcome.adoption.adopt.length,
      supersede: outcome.adoption.supersede.length,
      ambiguous: outcome.adoption.ambiguous.slice(0, 100).map((a) => ({ ...a, ...legacyView(outcome, a.legacyOrderId) })),
      unmatched: outcome.adoption.unmatched.slice(0, 100).map((a) => ({ ...a, ...legacyView(outcome, a.legacyOrderId) })),
      ambiguousCount: outcome.adoption.ambiguous.length,
      unmatchedCount: outcome.adoption.unmatched.length,
    },
  };
}

export async function handlePreview(request: Request): Promise<Response> {
  const g = await gate(request);
  if (!g.ok) return g.response;
  const parsed = await readForm(request, g);
  if (!parsed.ok) return parsed.response;
  const outcome = await prepareUpload(prisma, parsed.input);
  return json(previewBody(outcome));
}

export async function handleUpload(request: Request): Promise<Response> {
  const g = await gate(request);
  if (!g.ok) return g.response;
  const parsed = await readForm(request, g);
  if (!parsed.ok) return parsed.response;
  if (!parsed.planHash) return json({ error: "Check the file first." }, 400);

  const outcome = await applyUpload(prisma, { ...parsed.input, planHash: parsed.planHash, actorId: g.session.user.id });
  if (outcome.status === "APPLIED") return json({ status: "APPLIED", uploadId: outcome.uploadId, summary: outcome.summary, retentionCleared: outcome.retentionCleared });
  if (outcome.status === "ALREADY_LOADED") return json({ status: "ALREADY_LOADED", uploadId: outcome.uploadId, message: "This exact file was already loaded. Nothing was changed." });
  if (outcome.status === "PLAN_CHANGED") return json({ status: "PLAN_CHANGED", message: "The data changed since the check. Check the file again." }, 409);

  await writeAudit(prisma, {
    actorId: g.session.user.id, action: "UPLOAD_REFUSED", targetType: "ReportUpload",
    metadata: { filename: parsed.input.filename, kind: parsed.input.kind, reason: outcome.reason, issues: (outcome.issues as { code?: string; message?: string }[]).slice(0, 10) },
  });
  const status = outcome.reason === "FORCE_REQUIRED" ? 403 : 422;
  return json({ status: "REFUSED", reason: outcome.reason, issues: (outcome.issues as unknown[]).slice(0, 200) }, status);
}

export async function handleClearOldFiles(request: Request): Promise<Response> {
  const g = await gate(request);
  if (!g.ok) return g.response;
  const days = await getSetting("UPLOAD_RAW_RETENTION_DAYS", prisma);
  const count = await clearOldStoredFiles(prisma, new Date(), days);
  await writeAudit(prisma, { actorId: g.session.user.id, action: "RAW_FILES_CLEARED", targetType: "ReportUpload", metadata: { count, retentionDays: days, by: "button" } });
  return json({ cleared: count, retentionDays: days });
}
