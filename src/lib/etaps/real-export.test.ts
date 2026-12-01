import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildOrder, type BuildContext } from "@/lib/etaps/build-order";
import { parseReport } from "@/lib/etaps/parse-report";
import { adaptRealExport, describeLayout, isRealExport, REAL_EXPORT_HEADERS } from "@/lib/etaps/real-export";
import { readCsvGrid } from "@/lib/etaps/read-csv";
import { checkRollingWindow } from "@/lib/etaps/windows";
import { draftBlockUntil } from "@/lib/history/rules";

const HEADERS = ["Invoice", "Date", "Customer", "Phone", "City", "Address", "Courier", "Tracking", "Order status", "Shipping status", "Ops status", "Total", "Payment", "Products"];
const row = (inv: string, date: string, phone: string, os: string, ss: string, ops: string, total: string) => [inv, date, "Some Name", phone, "Karachi", "Street 1", "postex", "T1", os, ss, ops, total, "due", "Item x1"];
const GRID = {
  headers: HEADERS,
  dataRows: [
    row("#100001", "2026-11-08 10:00", "+923001234567", "final", "delivered", "dispatched", "4500"),
    row("2026/12345", "2026-11-09 11:30", "+923007654321", "final", "In Transit", "in_transit", "3000"),
    row("#100003", "2026-11-09 12:00", "+923001112222", "draft", "shopify fulfilled", "", "2500"),
    row("#100004", "2026-11-05 12:00", "+923003334444", "draft", "ordered", "", "2600"),
    row("#100005", "2026-11-09 13:00", "+923005556666", "merged", "merged", "", "2700"),
  ],
};
const bytes = (text: string) => new TextEncoder().encode(text);

describe("the real etaps export layout", () => {
  it("is recognised by its columns, the template is not", () => {
    expect(isRealExport(HEADERS)).toBe(true);
    expect(isRealExport(["#Invoice", "Date", "Contact Number", "Total amount", "Order Status", "Order Source", "Products"])).toBe(false);
    // new etaps columns never break the detection (the order-status columns are what identify it)
    expect(isRealExport([...HEADERS, "Ops status", "Created by", "Shipping date", "A column etaps adds next year"])).toBe(true);
  });
  it("is turned into the template columns; drafts, merged and duplicates are left out and counted", () => {
    const r = adaptRealExport(GRID)!;
    expect(r.grid.headers).toEqual(REAL_EXPORT_HEADERS);
    expect(r.grid.dataRows).toHaveLength(2);
    expect(r.skipped).toEqual({ DRAFT: 2, MERGED: 1, DUPLICATE: 0 });
    expect(r.grid.dataRows[0].slice(0, 5)).toEqual(["#100001", "11/08/2026 10:00", "+923001234567", "4500", "final | delivered | dispatched"]);
    expect(r.statusWords).toEqual({ "final | delivered | dispatched": "DELIVERED", "final | in transit | in_transit": "SHIPPED" });
  });
  it("remembers every draft with a usable phone, for the recent-draft pause", () => {
    const r = adaptRealExport(GRID)!;
    expect(r.drafts.map((d) => d.phoneE164).sort()).toEqual(["+923001112222", "+923003334444"]);
    expect(draftBlockUntil(r.drafts.find((d) => d.phoneE164 === "+923001112222")!.at, "2026-11-10", 30, 14)).toBe("2026-11-23"); // 14 days from the draft's own date
    expect(draftBlockUntil(r.drafts.find((d) => d.phoneE164 === "+923003334444")!.at, "2026-11-10", 30, 14)).toBe("2026-11-19");
  });
  it("goes through the existing parser and builder: website order, and a manual invoice that counts as UNKNOWN with no credit", () => {
    const r = adaptRealExport(GRID)!;
    const parsed = parseReport({ grid: r.grid, kind: "DAILY", filename: "orders-2026-11-10.csv", uploadedAt: new Date("2026-11-10T07:00:00Z"), windowMode: "ROLLING" });
    expect(parsed.status).toBe("ACCEPTED_WITH_WARNINGS"); // Created By is missing
    expect(parsed.rows).toHaveLength(2);
    const ctx: BuildContext = { statusMap: r.statusWords, usernames: new Map(), websiteInvoicePattern: "^#", replacementLimit: 250, testPhones: new Set(), manualWithoutCreatedByIsUnknown: true };
    const [web, manual] = parsed.rows.map((x) => buildOrder(x, ctx));
    expect(web).toMatchObject({ kind: "ORDER", record: { channel: "WEBSITE", state: "DELIVERED", statusRaw: "final | delivered | dispatched" } });
    expect(manual).toMatchObject({ kind: "ORDER", record: { channel: "UNKNOWN", createdByUsername: null, state: "SHIPPED" } });
    // without the flag (the older layouts) a manual invoice with no Created By is still held
    expect(buildOrder(parsed.rows[1], { ...ctx, manualWithoutCreatedByIsUnknown: false }).kind).toBe("HELD");
  });
  it("is read from a csv upload", () => {
    const text = `${HEADERS.join(",")}\n#1,2026-11-08 10:00,"A, B",+923001234567,K,S,postex,T,final,delivered,dispatched,4500,due,Item`;
    const g = readCsvGrid(bytes(text));
    expect(g.ok && g.grid.dataRows[0][2]).toBe("A, B");
    expect(readCsvGrid(bytes(text), { maxRows: 0 }).ok).toBe(false);
  });
});

// The export as of 28 Nov 2026: the same columns plus "Created by" and "Shipping date" at the end, and a byte-order mark in front of "Invoice".
const NEW_HEADERS = ["﻿Invoice", "Date", "Customer", "Phone", "City", "Address", "Courier", "Tracking", "Order status", "Shipping status", "Ops status", "Total", "Payment", "Products", "Products with qty", "Total pieces", "Courier status", "Created by", "Shipping date"];
const newRow = (inv: string, date: string, phone: string, os: string, ss: string, ops: string, total: string, by: string, ship: string) =>
  [inv, date, "Some Name", phone, "Karachi", "Street 1", "postex", "T1", os, ss, ops, total, "due", "Item x1", "Item x1 (1)", "1", "ok", by, ship];
const NEW_GRID = {
  headers: NEW_HEADERS,
  dataRows: [
    newRow("#200001", "2026-11-20 10:00", "+923001234567", "final", "delivered", "delivered", "4500", "Mr Etaps Admin", "2026-11-21 09:30"),
    newRow("2026/50001", "2026-11-21 11:30", "+923007654321", "final", "waiting for advice", "in_transit", "3000", "Miss Huma", "2026-11-22 08:00"),
    newRow("2026/50002", "2026-11-21 12:30", "+923001112233", "final", "ordered", "booked", "2800", "Nobody Known", ""),
    newRow("#200002", "2026-11-22 12:00", "+923001112222", "draft", "shopify fulfilled", "", "2500", "Mr Etaps Admin", ""),
  ],
};

describe("the etaps export with Created by and Shipping date (28 Nov 2026)", () => {
  it("is recognised even with the byte-order mark and the extra columns", () => {
    expect(isRealExport(NEW_HEADERS)).toBe(true);
    expect(describeLayout(NEW_HEADERS)).toMatchObject({ layout: "ETAPS_EXPORT", missingForExport: [] });
    expect(describeLayout(NEW_HEADERS).headersFound[0]).toBe("Invoice");
  });
  it("carries Created by and Shipping date through as the template's Created By and Order Shipped At", () => {
    const r = adaptRealExport(NEW_GRID)!;
    expect(r.usesCreatedBy && r.usesShippingDate).toBe(true);
    expect(r.grid.headers.slice(-2)).toEqual(["Created By", "Order Shipped At"]);
    expect(r.grid.dataRows).toHaveLength(3); // the draft is left out
    expect(r.grid.dataRows[0].slice(-2)).toEqual(["Mr Etaps Admin", "11/21/2026 09:30"]);
    expect(r.grid.dataRows[2].slice(-2)).toEqual(["Nobody Known", ""]);
    expect(r.statusWords["final | waiting for advice | in_transit"]).toBe("SHIPPED");
  });
  it("a mapped agent gets the manual order and the credit, an unknown name is held and listed, the website order stays a website order", () => {
    const r = adaptRealExport(NEW_GRID)!;
    const parsed = parseReport({ grid: r.grid, kind: "DAILY", filename: "orders-2026-11-28.csv", uploadedAt: new Date("2026-11-28T07:00:00Z"), windowMode: "ROLLING" });
    expect(parsed.issues.some((i) => i.code === "MISSING_IMPORTANT_COLUMN" && i.field === "createdBy")).toBe(false); // so no "Created By is missing" tick
    expect(parsed.rows[0].shippedAt).toBeInstanceOf(Date);
    expect(parsed.rows[2].shippedAt).toBeNull();
    const ctx: BuildContext = {
      statusMap: r.statusWords, usernames: new Map([["miss huma", "CALL_AGENT" as const], ["mr etaps admin", "WEBSITE" as const]]), websiteInvoicePattern: "^#", replacementLimit: 250, testPhones: new Set(), manualWithoutCreatedByIsUnknown: true,
    };
    const [web, manual, stranger] = parsed.rows.map((x) => buildOrder(x, ctx));
    expect(web).toMatchObject({ kind: "ORDER", record: { channel: "WEBSITE", state: "DELIVERED" } });
    expect(manual).toMatchObject({ kind: "ORDER", record: { channel: "CALL", createdByUsername: "Miss Huma", state: "SHIPPED" } });
    expect(stranger).toMatchObject({ kind: "HELD", code: "UNKNOWN_SOURCE", newUsername: "Nobody Known" });
  });
  it("an unreadable shipping date is left blank and counted; the file is not refused", () => {
    const g = { headers: NEW_HEADERS, dataRows: [newRow("#200001", "2026-11-20 10:00", "+923001234567", "final", "delivered", "delivered", "4500", "Mr Etaps Admin", "21/11/2026")] };
    const r = adaptRealExport(g)!;
    expect(r.shippingDatesUnreadable).toBe(1);
    expect(r.grid.dataRows[0].slice(-1)).toEqual([""]);
    expect(parseReport({ grid: r.grid, kind: "DAILY", filename: "orders-2026-11-28.csv", uploadedAt: new Date("2026-11-28T07:00:00Z"), windowMode: "ROLLING" }).status).not.toBe("REJECTED");
  });
  it("the older export (no Created by, no Shipping date) still works exactly as before", () => {
    const r = adaptRealExport(GRID)!;
    expect(r.usesCreatedBy || r.usesShippingDate).toBe(false);
    expect(r.grid.headers).toEqual(REAL_EXPORT_HEADERS);
  });
});

describe("saying what was wrong with a refused file", () => {
  it("names the layout it took the file for, and the headers it found (names only)", () => {
    expect(describeLayout(["Invoice", "Date", "Phone", "Total", "Order status", "Shipping status"])).toMatchObject({ layout: "ETAPS_EXPORT", missingForExport: ["Ops status"] });
    expect(describeLayout(["#Invoice", "Date", "Contact Number", "Total amount"]).layout).toBe("TEMPLATE");
    const unknown = describeLayout(["A", "", "B"]);
    expect(unknown).toMatchObject({ layout: "UNKNOWN", headersFound: ["A", "B"] });
  });
  it("the upload adds that message to a refused file", () => {
    const src = readFileSync(path.join(process.cwd(), "src/lib/etaps/prepare-upload.ts"), "utf8");
    expect(src).toContain("describeLayout(clean.headers)");
    expect(src).toContain('"LAYOUT_DETECTED"');
    expect(src).toContain("Headers found");
  });
});

describe("rolling window of the real export", () => {
  const d = (s: string) => new Date(`${s}T10:00:00Z`);
  it("accepts a file that spans several days up to the export day", () => {
    expect(checkRollingWindow({ orderDates: [d("2026-10-28"), d("2026-11-09")], exportDay: "2026-11-10" }).status).toBe("OK");
  });
  it("rejects orders dated after the export day, and a span that is too long (the Owner may force)", () => {
    const after = checkRollingWindow({ orderDates: [d("2026-11-12")], exportDay: "2026-11-10" });
    expect(after).toMatchObject({ status: "REJECTED", forceable: true });
    const long = checkRollingWindow({ orderDates: [d("2026-01-01"), d("2026-11-09")], exportDay: "2026-11-10" });
    expect(long).toMatchObject({ status: "REJECTED", forceable: true });
  });
  it("an empty file needs the confirmation tick", () => {
    expect(checkRollingWindow({ orderDates: [], exportDay: "2026-11-10" }).status).toBe("NEEDS_CONFIRMATION");
    expect(checkRollingWindow({ orderDates: [], exportDay: "2026-11-10", confirmedEmpty: true }).status).toBe("OK");
  });
});
