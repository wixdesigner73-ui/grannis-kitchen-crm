// "Check" step of an etaps upload: reads the file, applies every rule and works out exactly what saving
// would do, WITHOUT writing anything. The preview shows this; the confirm step runs it again and only
// saves if the plan is identical (planHash). Reads go through `db` (the Prisma client or a transaction).

import type { Prisma } from "@/generated/prisma/client";
import { adoptLegacyOrders, type AdoptionPlan, type IncomingSale, type LegacyOrder } from "@/lib/etaps/adopt-legacy";
import { buildOrder, type BuildContext, type BuildResult, type OrderRecord } from "@/lib/etaps/build-order";
import { chunksOf, loadOrderRowsByCustomer } from "@/lib/etaps/customer-totals";
import type { OrderRowForTotals } from "@/lib/etaps/legacy-state";
import { localFromE164 } from "@/lib/phone";
import { projectCustomerImpact, type CustomerImpact, type ImpactCustomer } from "@/lib/etaps/customer-impact";
import type { EtapsIssue } from "@/lib/etaps/issue";
import type { ReportKind } from "@/lib/etaps/mapping";
import { parseReportAsync, type ParseResult } from "@/lib/etaps/parse-report";
import { planFingerprint, sha256Hex } from "@/lib/etaps/plan-hash";
import { planUpsert, type ExistingOrder, type UpsertPlan } from "@/lib/etaps/plan-upsert";
import { readXlsxGrid, yieldToEventLoop } from "@/lib/etaps/read-grid";
import { readCsvGrid } from "@/lib/etaps/read-csv";
import { adaptRealExport, describeLayout } from "@/lib/etaps/real-export";
import { draftBlockUntil, laterDay } from "@/lib/history/rules";
import { issue } from "@/lib/etaps/issue";
import { summariseUpload, type UploadSummary } from "@/lib/etaps/summarise";
import { normaliseUsername, type EtapsRole } from "@/lib/ledger/classify-order";
import type { OrderState } from "@/lib/ledger/order-state";
import { getSettings } from "@/lib/settings/store";
import { karachiDateKey, type DateKey } from "@/lib/time";

type Db = Prisma.TransactionClient;

export type UploadInput = {
  bytes: Uint8Array;
  filename: string;
  kind: ReportKind;
  chosenDay: DateKey | null;
  uploadedAt: Date;
  confirmedEmpty: boolean;
  createdByConfirmed: boolean;
  forceAllowed: boolean; // the caller's permission (Owner only)
  force: { day: DateKey; reason: string } | null;
};

export type Requirements = { createdByConfirmation: boolean; emptyDayConfirmation: boolean; forceWindow: boolean };

export type PreparedRejected = {
  status: "REJECTED" | "NEEDS_CONFIRMATION";
  issues: EtapsIssue[];
  requires: Requirements;
  expectedDay: DateKey | null;
  expectedWindow: { fromKey: DateKey; toKey: DateKey } | null;
  daysFound: DateKey[];
  sha256: string;
};

export type PreparedAlreadyLoaded = { status: "ALREADY_LOADED"; uploadId: string; uploadedAt: Date; sha256: string };

export type PreparedReady = {
  status: "READY";
  sha256: string;
  kind: ReportKind;
  filename: string;
  parse: ParseResult;
  issues: EtapsIssue[];
  built: BuildResult[];
  plan: UpsertPlan;
  adoption: AdoptionPlan;
  summary: UploadSummary;
  impact: CustomerImpact;
  requires: Requirements;
  forced: { day: DateKey; reason: string } | null;
  chosenDay: DateKey | null;
  planHash: string;
  customerIdsByPhone: Map<string, string>; // existing customers of the touched phones
  legacyPhoneById: Map<string, string>; // legacy order id -> its customer's phone (for the totals of superseded orders)
  legacyInfoById: Map<string, { phone: string; name: string; total: number; orderDate: Date }>; // to show ambiguous/unmatched orders to the manager
  newCustomerPhones: string[];
  existingByInvoice: Map<string, ExistingOrder>; // stored etaps orders AND adopted legacy orders (as virtual existing)
  draftPauses: [string, DateKey][]; // real export only: phone -> first day contact is allowed again (a recent draft order)
};

export type PrepareOutcome = PreparedRejected | PreparedAlreadyLoaded | PreparedReady;

const MB = 1024 * 1024;
const IN_CHUNK = 1000;

const toNumber = (v: { toString(): string } | number | null | undefined): number | null => (v === null || v === undefined ? null : Number(v));

function expectedSummary(parse: ParseResult) {
  return {
    expectedDay: parse.expectedDay,
    expectedWindow: parse.expectedWindow ? { fromKey: parse.expectedWindow.fromKey, toKey: parse.expectedWindow.toKey } : null,
    daysFound: parse.window?.daysFound ?? [],
  };
}

export async function prepareUpload(db: Db, input: UploadInput): Promise<PrepareOutcome> {
  const sha256 = sha256Hex(input.bytes);
  const none: Requirements = { createdByConfirmation: false, emptyDayConfirmation: false, forceWindow: false };
  const rejected = (issues: EtapsIssue[], extra: Partial<PreparedRejected> = {}): PreparedRejected => ({
    status: "REJECTED", issues, requires: none, expectedDay: null, expectedWindow: null, daysFound: [], sha256, ...extra,
  });

  // the same file twice changes nothing
  const already = await db.reportUpload.findUnique({ where: { kind_sha256: { kind: input.kind, sha256 } }, select: { id: true, uploadedAt: true } });
  if (already) return { status: "ALREADY_LOADED", uploadId: already.id, uploadedAt: already.uploadedAt, sha256 };

  const settings = await getSettings(["UPLOAD_MAX_MB", "UPLOAD_MAX_ROWS", "REPLACEMENT_LIMIT", "WEBSITE_INVOICE_PATTERN", "DRAFT_WINDOW_DAYS", "DRAFT_BLOCK_DAYS"], db);
  const maxRows = settings.UPLOAD_MAX_ROWS as number;

  const limits = { maxBytes: (settings.UPLOAD_MAX_MB as number) * MB, maxRows };
  const grid = /.csv$/i.test(input.filename) ? readCsvGrid(input.bytes, limits) : await readXlsxGrid(input.bytes, limits);
  if (!grid.ok) return rejected(grid.errors);
  // a byte-order mark in front of the first header (Excel and some exports add one) is not part of its name
  const clean = { headers: grid.grid.headers.map((h) => (typeof h === "string" ? h.replace(/^\uFEFF/, "") : h)), dataRows: grid.grid.dataRows };
  // the real etaps export has its own column names and three status columns: turned into the template layout here
  const real = adaptRealExport(clean);

  const parse = await parseReportAsync({
    grid: real ? real.grid : clean, windowMode: real ? "ROLLING" : undefined, kind: input.kind, filename: input.filename, uploadedAt: input.uploadedAt,
    chosenDay: input.chosenDay, confirmedEmpty: input.confirmedEmpty, maxRows,
  });
  const issues = [...parse.issues];
  if (real) {
    const left = real.skipped.DRAFT + real.skipped.MERGED + real.skipped.DUPLICATE;
    const who = real.usesCreatedBy
      ? "Created by is used: names are matched through the etaps username screen, and a new name goes to that list (its manual orders wait there until you say who it is)."
      : "The file has no Created by: a website invoice is a website order, a manual invoice counts as a sale with channel unknown and nobody is credited.";
    issues.push(issue("WARNING", "REAL_EXPORT_LAYOUT", `This is the etaps export layout. ${left} row(s) were left out (${real.skipped.DRAFT} draft, ${real.skipped.MERGED} merged, ${real.skipped.DUPLICATE} duplicate). ${who}`));
    if (real.shippingDatesUnreadable > 0) issues.push(issue("WARNING", "SHIPPING_DATE_UNREADABLE", `${real.shippingDatesUnreadable} Shipping date value(s) were not in the form YYYY-MM-DD HH:mm and were left blank; those orders were still loaded.`));
  } else if (parse.issues.some((i) => i.code === "MISSING_COLUMN")) {
    // a refused file says which layout it was taken for, and which headers it really has (header names only, never values)
    const g = describeLayout(clean.headers);
    const layoutText = g.layout === "ETAPS_EXPORT" ? `the etaps export layout, but it lacks: ${g.missingForExport.join(", ")}` : g.layout === "TEMPLATE" ? "the upload template layout" : "neither the etaps export nor the template";
    issues.push(issue("ERROR", "LAYOUT_DETECTED", `Layout detected: ${layoutText}. Headers found (${g.headersFound.length}): ${g.headersFound.join(" | ")}.`));
  }

  if (parse.status === "NEEDS_CONFIRMATION") {
    return { ...rejected(issues, { requires: { ...none, emptyDayConfirmation: true } }), status: "NEEDS_CONFIRMATION", ...expectedSummary(parse) };
  }

  // a wrong-day file: only the Owner, with the typed day and a written reason
  let forced: { day: DateKey; reason: string } | null = null;
  let forceWindow = false;
  if (parse.status === "REJECTED") {
    if (!parse.forceable) return rejected(issues, expectedSummary(parse));
    forceWindow = true;
    const expected = parse.expectedDay ?? parse.expectedWindow?.toKey ?? null;
    const reasonOk = !!input.force && input.force.reason.trim().length >= 10;
    if (!(input.forceAllowed && input.force && reasonOk && input.force.day === expected)) {
      return rejected(issues, { requires: { ...none, forceWindow: true }, ...expectedSummary(parse) });
    }
    forced = { day: input.force.day, reason: input.force.reason.trim() };
  }

  const createdByMissing = issues.some((i) => i.code === "MISSING_IMPORTANT_COLUMN" && i.field === "createdBy");

  // ---- lookups
  const [statusRows, userRows, testRows] = await Promise.all([db.orderStatusMap.findMany(), db.etapsUser.findMany(), db.testPhone.findMany()]);
  const statusMap: Record<string, OrderState> = {};
  for (const r of statusRows) statusMap[r.rawValue] = r.state;
  for (const [word, state] of Object.entries(real?.statusWords ?? {})) statusMap[word] ??= state; // the three status columns joined, mapped by the history status table
  const usernames = new Map<string, EtapsRole | null>();
  for (const u of userRows) usernames.set(normaliseUsername(u.username), u.etapsRole);
  const ctx: BuildContext = {
    statusMap, usernames, testPhones: new Set(testRows.map((t) => t.phoneE164)),
    websiteInvoicePattern: settings.WEBSITE_INVOICE_PATTERN as string, replacementLimit: settings.REPLACEMENT_LIMIT as number,
    manualWithoutCreatedByIsUnknown: !!real,
  };

  let built: BuildResult[] = [];
  for (const [i, row] of parse.rows.entries()) {
    built.push(buildOrder(row, ctx));
    if ((i + 1) % 1000 === 0) await yieldToEventLoop();
  }

  // A phone whose local form already belongs to a different customer cannot get a new customer record
  // (the local number is unique). Its rows are held for the manager instead of failing the whole upload.
  const knownByE164 = new Set<string>();
  for (const group of chunksOf([...new Set(built.flatMap((b) => (b.kind === "ORDER" ? [b.record.phoneE164] : [])))], IN_CHUNK)) {
    for (const c of await db.customer.findMany({ where: { phoneE164: { in: group } }, select: { phoneE164: true } })) knownByE164.add(c.phoneE164!);
  }
  const unknownPhones = [...new Set(built.flatMap((b) => (b.kind === "ORDER" && !knownByE164.has(b.record.phoneE164) ? [b.record.phoneE164] : [])))];
  const clashing = new Set<string>();
  for (const group of chunksOf(unknownPhones, IN_CHUNK)) {
    const locals = group.map((p) => localFromE164(p)).filter((l): l is string => !!l);
    const clash = await db.customer.findMany({ where: { phone: { in: locals } }, select: { phone: true } });
    const clashLocals = new Set(clash.map((c) => c.phone));
    for (const p of group) if (clashLocals.has(localFromE164(p) ?? "")) clashing.add(p);
  }
  if (clashing.size > 0) {
    const rowByInvoice = new Map(parse.rows.map((r) => [r.invoiceNo, r]));
    built = built.map((b) =>
      b.kind === "ORDER" && clashing.has(b.record.phoneE164)
        ? { kind: "HELD" as const, code: "PHONE_CLASH" as const, reason: "this phone number clashes with a different customer already in the CRM", row: rowByInvoice.get(b.record.invoiceNo)!, newUsername: b.newUsername, unmappedStatus: b.unmappedStatus }
        : b
    );
  }
  const records: OrderRecord[] = built.flatMap((b) => (b.kind === "ORDER" ? [b.record] : []));

  // ---- stored orders for these invoices (etaps orders already in the CRM)
  const existing: ExistingOrder[] = [];
  const existingIds = new Map<string, string>(); // invoice -> order id
  for (const invoices of chunksOf(records.map((r) => r.invoiceNo), IN_CHUNK)) {
    const rows = await db.order.findMany({
      where: { invoiceNo: { in: invoices } },
      include: { customer: { select: { phoneE164: true } }, lastUpload: { select: { kind: true } } },
    });
    for (const o of rows) {
      existingIds.set(o.invoiceNo!, o.id);
      existing.push({
        id: o.id, invoiceNo: o.invoiceNo!, customerPhoneE164: o.customer.phoneE164, total: Number(o.totalAmount), orderDate: o.orderDate,
        channel: o.channel, createdByUsername: o.createdByUsername, orderSourceRaw: o.orderSourceRaw, statusRaw: o.statusRaw, state: o.state,
        statusUpdatedAt: o.statusUpdatedAt, lastUploadKind: o.lastUpload?.kind ?? null, shippedAt: o.shippedAt, deliveredAt: o.deliveredAt,
        cancelReason: o.cancelReason, deliveryCharges: toNumber(o.deliveryCharges), paymentMethod: o.paymentMethod, courier: o.courier,
        productsText: o.productsText, itemsComplete: o.itemsComplete, isReplacement: o.isReplacement,
      });
    }
  }

  // ---- customers of the touched phones, and their older orders (for matching and for the totals preview)
  const phones = [...new Set(records.map((r) => r.phoneE164))];
  const customers: { id: string; name: string; phone: string; phoneE164: string | null; totalOrders: number; lifetimeValue: unknown; averageReorderDays: number | null; expectedReorderDate: Date | null; deliverySuccessRate: unknown; hasOpenOrder: boolean }[] = [];
  for (const group of chunksOf(phones, IN_CHUNK)) {
    customers.push(...(await db.customer.findMany({
      where: { phoneE164: { in: group } },
      select: { id: true, name: true, phone: true, phoneE164: true, totalOrders: true, lifetimeValue: true, averageReorderDays: true, expectedReorderDate: true, deliverySuccessRate: true, hasOpenOrder: true },
    })));
  }
  const customerIdsByPhone = new Map(customers.map((c) => [c.phoneE164!, c.id]));
  const phoneById = new Map(customers.map((c) => [c.id, c.phoneE164!]));
  const nameByPhone = new Map(customers.map((c) => [c.phoneE164!, c.name]));
  const rowsByCustomer = await loadOrderRowsByCustomer(db, customers.map((c) => c.id));

  // ---- legacy orders (no invoice number) that may match an incoming row
  const legacy: LegacyOrder[] = [];
  const legacyRows = new Map<string, { id: string; total: number; orderDate: Date; phone: string }>();
  for (const [customerId, rows] of rowsByCustomer) {
    for (const r of rows) {
      if (r.invoiceNo !== null || r.supersededById !== null) continue;
      const phone = phoneById.get(customerId)!;
      legacy.push({ id: r.id, customerPhoneE164: phone, orderDate: r.orderDate, total: r.totalAmount, source: r.source as LegacyOrder["source"], isSynthetic: r.isSynthetic });
      legacyRows.set(r.id, { id: r.id, total: r.totalAmount, orderDate: r.orderDate, phone });
    }
  }
  const incoming: IncomingSale[] = records.map((r) => ({
    invoiceNo: r.invoiceNo, phoneE164: r.phoneE164, orderDate: r.orderDate, total: r.total, isReplacement: r.isReplacement, existingOrderId: existingIds.get(r.invoiceNo) ?? null,
  }));
  const adoption = adoptLegacyOrders(legacy, incoming);

  // an adopted legacy order takes the invoice number, so the etaps row updates it instead of creating a duplicate
  const virtual: ExistingOrder[] = adoption.adopt.map((a) => {
    const l = legacyRows.get(a.legacyOrderId)!;
    return {
      id: l.id, invoiceNo: a.invoiceNo, customerPhoneE164: l.phone, total: l.total, orderDate: l.orderDate, channel: "UNKNOWN", createdByUsername: null,
      orderSourceRaw: null, statusRaw: null, state: "UNMAPPED", statusUpdatedAt: null, lastUploadKind: null, shippedAt: null, deliveredAt: null,
      cancelReason: null, deliveryCharges: null, paymentMethod: null, courier: null, productsText: null, itemsComplete: false, isReplacement: false,
    };
  });
  const allExisting = [...existing, ...virtual];
  const plan = planUpsert(allExisting, records, { kind: input.kind });
  const summary = summariseUpload({ built, plan, adoption });

  // ---- what the customers' cached totals will do
  const overlays = new Map<string, Partial<OrderRowForTotals>>();
  for (const u of plan.update) {
    const set: Partial<OrderRowForTotals> = {};
    if (u.changes.total) set.totalAmount = u.changes.total.to as number;
    if (u.changes.state) set.state = u.changes.state.to as OrderState;
    if (u.changes.deliveredAt) set.deliveredAt = u.changes.deliveredAt.to as Date;
    if (u.changes.isReplacement) set.isReplacement = u.changes.isReplacement.to as boolean;
    if (u.changes.orderDate) set.orderDate = u.changes.orderDate.to as Date;
    set.invoiceNo = u.invoiceNo; // an adopted legacy order now has one
    overlays.set(u.orderId, set);
  }
  const impactCustomers = new Map<string, ImpactCustomer>(
    customers.map((c) => [c.phoneE164!, {
      id: c.id, name: c.name, phone: c.phone,
      cached: { totalOrders: c.totalOrders, lifetimeValue: Number(c.lifetimeValue), averageReorderDays: c.averageReorderDays, expectedReorderDate: c.expectedReorderDate, deliverySuccessRate: toNumber(c.deliverySuccessRate as number | null), hasOpenOrder: c.hasOpenOrder },
    }])
  );
  const impact = projectCustomerImpact({
    customersByPhone: impactCustomers, ordersByCustomerId: rowsByCustomer, orderOverlays: overlays,
    supersededOrderIds: new Set(adoption.supersede.map((s) => s.legacyOrderId)), creates: plan.create,
  });

  const newCustomerPhones = [...new Set(plan.create.map((r) => r.phoneE164))].filter((p) => !customerIdsByPhone.has(p)).sort();
  const requires: Requirements = { createdByConfirmation: createdByMissing, emptyDayConfirmation: false, forceWindow };
  const effectiveDay = parse.expectedDay ?? parse.expectedWindow?.toKey ?? null;

  // recent draft orders (real export only) pause contact until blockDays after the draft's own date
  const draftPauseMap = new Map<string, DateKey>();
  const uploadDay = karachiDateKey(input.uploadedAt);
  for (const d of real?.drafts ?? []) {
    const until = draftBlockUntil(d.at, uploadDay, settings.DRAFT_WINDOW_DAYS as number, settings.DRAFT_BLOCK_DAYS as number);
    if (until) draftPauseMap.set(d.phoneE164, laterDay(draftPauseMap.get(d.phoneE164) ?? null, until)!);
  }
  const draftPauses = [...draftPauseMap].sort(([a], [b]) => a.localeCompare(b));

  const planHash = planFingerprint({
    sha256, kind: input.kind, effectiveDay, forced, createdByMissing,
    create: plan.create.map((r) => [r.invoiceNo, r.phoneE164, r.total, r.state, r.channel]),
    update: plan.update.map((u) => [u.invoiceNo, u.orderId, u.changes]),
    unchanged: plan.unchanged, conflicts: plan.conflicts.map((c) => c.invoiceNo),
    held: built.flatMap((b) => (b.kind === "HELD" ? [[b.row.invoiceNo, b.code]] : [])),
    tests: built.flatMap((b) => (b.kind === "TEST" ? [b.invoiceNo] : [])),
    adoption, newCustomerPhones, summary, draftPauses,
  });

  return {
    status: "READY", sha256, kind: input.kind, filename: input.filename, parse, issues, built, plan, adoption, summary, impact, requires, forced,
    chosenDay: input.chosenDay, planHash, customerIdsByPhone, legacyPhoneById: new Map([...legacyRows].map(([id, l]) => [id, l.phone])),
    legacyInfoById: new Map([...legacyRows].map(([id, l]) => [id, { phone: l.phone, name: nameByPhone.get(l.phone) ?? "", total: l.total, orderDate: l.orderDate }])),
    newCustomerPhones, existingByInvoice: new Map(allExisting.map((e) => [e.invoiceNo, e])), draftPauses,
  };
}
