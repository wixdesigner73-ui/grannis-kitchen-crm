import { describe, expect, it } from "vitest";
import { instantFromKarachi } from "@/lib/time";
import { parseReport, parseReportAsync } from "@/lib/etaps/parse-report";

const DAILY_HEADERS = ["#Invoice", "Date", "Contact Number", "Customer name", "Total amount", "Delivery Charges", "Order Source", "Created By", "Order Status", "Payment Method", "Products", "City", "Shipping Address", "Order Shipped At"];
const WEEKLY_HEADERS = ["#Invoice", "Date", "Contact Number", "Customer name", "Total amount", "Order Source", "Created By", "Order Type", "Order Status", "Payment Method", "Products", "Order Shipped At", "Delivery Date", "Status Updated At", "Cancel / Return Reason", "Courier"];
const YESTERDAY_HEADERS = ["Date", "Delivery Date", "Order Shipped At", "Total amount", "Customer name", "Shipping Address", "Contact Number", "Order Source", "Products", "#Invoice"];

const dailyRow = (invoice: string, date: string, createdBy = "Shopify"): unknown[] => [invoice, date, "+923001234567", "Fixture Customer", 2750, 250, "Shopify", createdBy, "Received", "COD", "1 x Oats-500g-1353-1", "Lahore", "House 1", "-"];
const weeklyRow = (invoice: string, date: string): unknown[] => [invoice, date, "+923001234567", "Fixture Customer", 2750, "Shopify", "Shopify", "Normal", "Delivered", "COD", "1 x Oats-500g-1353-1", "-", "-", "-", "-", "TCS"];

const uploaded = instantFromKarachi("2026-10-17", 30); // Saturday 00:30 Karachi, so the daily day is 2026-10-16

describe("parseReport: daily", () => {
  const grid = { headers: DAILY_HEADERS, dataRows: [dailyRow("#124500", "10/16/2026 14:35"), dailyRow("2026/11444", "10/16/2026 09:10", "CSR 1")] };

  it("accepts a file for the day before the upload (the Order Type warning only)", () => {
    const r = parseReport({ grid, kind: "DAILY", filename: "etaps_daily_2026-10-16.xlsx", uploadedAt: uploaded });
    expect(r.status).toBe("ACCEPTED_WITH_WARNINGS");
    expect(r.expectedDay).toBe("2026-10-16");
    expect(r.rows).toHaveLength(2);
    expect(r.issues.map((i) => i.code)).toEqual(["MISSING_IMPORTANT_COLUMN"]);
  });

  it("rejects the same file when the upload day is two days later", () => {
    const r = parseReport({ grid, kind: "DAILY", filename: "etaps_daily_2026-10-16.xlsx", uploadedAt: instantFromKarachi("2026-10-19", 600) });
    expect(r.status).toBe("REJECTED");
    expect(r.forceable).toBe(true);
    expect(r.issues.some((i) => i.code === "WRONG_DAY")).toBe(true);
  });

  it("accepts it when the uploader picks the right day", () => {
    const r = parseReport({ grid, kind: "DAILY", filename: "etaps_daily_2026-10-16.xlsx", uploadedAt: instantFromKarachi("2026-10-19", 600), chosenDay: "2026-10-16" });
    expect(r.status).toBe("ACCEPTED_WITH_WARNINGS");
    expect(r.expectedDay).toBe("2026-10-16");
  });

  it("the file name never decides: a wrong name on a right file is a warning", () => {
    const r = parseReport({ grid, kind: "DAILY", filename: "etaps_daily_2026-09-01.xlsx", uploadedAt: uploaded });
    expect(r.status).toBe("ACCEPTED_WITH_WARNINGS");
    expect(r.issues.map((i) => i.code)).toContain("STAMP_DIFFERS");
  });

  it("the file name never rescues a wrong-day file", () => {
    const r = parseReport({ grid, kind: "DAILY", filename: "etaps_daily_2026-10-19.xlsx", uploadedAt: instantFromKarachi("2026-10-20", 600) });
    expect(r.status).toBe("REJECTED");
  });

  it("refuses the whole file if one date is day-first", () => {
    const bad = { headers: DAILY_HEADERS, dataRows: [dailyRow("#1", "10/16/2026 14:35"), dailyRow("#2", "16/10/2026 14:35")] };
    const r = parseReport({ grid: bad, kind: "DAILY", filename: "x.xlsx", uploadedAt: uploaded });
    expect(r.status).toBe("REJECTED");
    expect(r.rows).toEqual([]);
    expect(r.issues.some((i) => i.code === "DATE_DD_MM" && i.rowNumber === 3)).toBe(true);
  });

  it("an empty day needs the tick", () => {
    const empty = { headers: DAILY_HEADERS, dataRows: [] };
    expect(parseReport({ grid: empty, kind: "DAILY", filename: "x.xlsx", uploadedAt: uploaded }).status).toBe("NEEDS_CONFIRMATION");
    expect(parseReport({ grid: empty, kind: "DAILY", filename: "x.xlsx", uploadedAt: uploaded, confirmedEmpty: true }).status).toBe("ACCEPTED_WITH_WARNINGS");
  });

  it("reports the row statistics", () => {
    const withBlank = { headers: DAILY_HEADERS, dataRows: [dailyRow("#1", "10/16/2026 10:00"), dailyRow("#1", "10/16/2026 10:00"), DAILY_HEADERS.map(() => null)] };
    const r = parseReport({ grid: withBlank, kind: "DAILY", filename: "x.xlsx", uploadedAt: uploaded });
    expect(r.stats).toEqual({ rowsRead: 2, rowsRejected: 0, blankRowsSkipped: 1, duplicatesIdentical: 1, duplicatesDifferent: 0 });
  });
});

describe("parseReportAsync", () => {
  it("gives the same answer as parseReport", async () => {
    const grid = { headers: DAILY_HEADERS, dataRows: [dailyRow("#124500", "10/16/2026 14:35"), dailyRow("2026/11444", "10/16/2026 09:10", "CSR 1")] };
    const input = { grid, kind: "DAILY" as const, filename: "etaps_daily_2026-10-16.xlsx", uploadedAt: uploaded };
    expect(await parseReportAsync(input)).toEqual(parseReport(input));
    const bad = { ...input, grid: { headers: DAILY_HEADERS, dataRows: [dailyRow("#1", "16/10/2026 14:35")] } };
    expect(await parseReportAsync(bad)).toEqual(parseReport(bad));
    const noStatus = { ...input, grid: { headers: ["#Invoice"], dataRows: [] } };
    expect(await parseReportAsync(noStatus)).toEqual(parseReport(noStatus));
  });
});

describe("parseReport: headers", () => {
  it("refuses the real 'Yesterday' layout (no Order Status) with a plain reason", () => {
    const r = parseReport({ grid: { headers: YESTERDAY_HEADERS, dataRows: [] }, kind: "DAILY", filename: "Yesterday Etaps Report Sample.xlsx", uploadedAt: uploaded });
    expect(r.status).toBe("REJECTED");
    expect(r.issues[0].message).toContain("Order Status");
    expect(r.forceable).toBe(false);
  });
  it("a daily layout uploaded as weekly is accepted with warnings about the missing weekly columns", () => {
    const r = parseReport({ grid: { headers: DAILY_HEADERS, dataRows: [dailyRow("#1", "10/11/2026 10:00")] }, kind: "WEEKLY", filename: "x.xlsx", uploadedAt: instantFromKarachi("2026-10-19", 600) });
    expect(r.issues.map((i) => i.field)).toEqual(expect.arrayContaining(["deliveredAt", "statusAt"]));
  });
});

describe("parseReport: weekly", () => {
  const monday = instantFromKarachi("2026-10-19", 30);
  it("accepts a clean 30-day file", () => {
    const grid = { headers: WEEKLY_HEADERS, dataRows: [weeklyRow("#1", "09/19/2026 10:00"), weeklyRow("#2", "10/18/2026 23:30")] };
    const r = parseReport({ grid, kind: "WEEKLY", filename: "etaps_status_2026-10-19.xlsx", uploadedAt: monday });
    expect(r.status).toBe("ACCEPTED");
    expect(r.expectedWindow?.toKey).toBe("2026-10-18");
    expect(r.issues).toEqual([]);
  });
  it("rejects a file with orders after the Sunday", () => {
    const grid = { headers: WEEKLY_HEADERS, dataRows: [weeklyRow("#1", "09/20/2026 10:00"), weeklyRow("#2", "10/19/2026 00:05")] };
    const r = parseReport({ grid, kind: "WEEKLY", filename: "x.xlsx", uploadedAt: monday });
    expect(r.status).toBe("REJECTED");
    expect(r.forceable).toBe(true);
  });
  it("the uploader can pick another end day", () => {
    const grid = { headers: WEEKLY_HEADERS, dataRows: [weeklyRow("#1", "10/01/2026 10:00"), weeklyRow("#2", "10/25/2026 10:00")] };
    expect(parseReport({ grid, kind: "WEEKLY", filename: "x.xlsx", uploadedAt: monday }).status).toBe("REJECTED");
    const r = parseReport({ grid, kind: "WEEKLY", filename: "x.xlsx", uploadedAt: monday, chosenDay: "2026-10-25" });
    expect(r.status).not.toBe("REJECTED");
    expect(r.expectedWindow?.toKey).toBe("2026-10-25");
  });
});
