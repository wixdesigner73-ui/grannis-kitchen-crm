// Puts the T7a checks in order for one report: headers, then rows and dates, then the window.
// The upload screen (T8) calls this with the grid from read-grid.ts; nothing here writes anywhere.

import { resolveHeaders, type ReportKind, type ReportMapping } from "@/lib/etaps/mapping";
import { validateRows, validateRowsAsync, type EtapsRow, type ValidationResult } from "@/lib/etaps/validate-rows";
import {
  checkDailyWindow,
  checkRollingWindow,
  rollingWindowOf,
  checkWeeklyWindow,
  dailyExpectedDay,
  filenameDate,
  weeklyExpectedWindow,
  weeklyWindowEndingOn,
  type ExpectedWindow,
  type WindowResult,
} from "@/lib/etaps/windows";
import type { EtapsIssue } from "@/lib/etaps/issue";
import type { Grid } from "@/lib/etaps/read-grid";
import type { DateKey } from "@/lib/time";

export type ParseStatus = "ACCEPTED" | "ACCEPTED_WITH_WARNINGS" | "REJECTED" | "NEEDS_CONFIRMATION";

export type ParseInput = {
  grid: Pick<Grid, "headers" | "dataRows">;
  kind: ReportKind;
  filename: string;
  uploadedAt: Date;
  // What the uploader chose on screen. Daily: the day the file should cover; weekly: the last day of the 30.
  chosenDay?: DateKey | null;
  confirmedEmpty?: boolean;
  mapping?: ReportMapping;
  maxRows?: number;
  // The real etaps export lists every order since the last export: checked as a rolling window instead of one day.
  windowMode?: "ROLLING";
};

export type ParseResult = {
  status: ParseStatus;
  rows: EtapsRow[];
  issues: EtapsIssue[];
  forceable: boolean; // a manager may override a REJECTED window with a typed date and reason (T8)
  expectedDay: DateKey | null; // daily
  expectedWindow: ExpectedWindow | null; // weekly
  window: WindowResult | null;
  stats: { rowsRead: number; rowsRejected: number; blankRowsSkipped: number; duplicatesIdentical: number; duplicatesDifferent: number };
};

const EMPTY_STATS = { rowsRead: 0, rowsRejected: 0, blankRowsSkipped: 0, duplicatesIdentical: 0, duplicatesDifferent: 0 };
const BASE = { rows: [], forceable: false, expectedDay: null, expectedWindow: null, window: null, stats: EMPTY_STATS };

// Synchronous (tests and small files) and asynchronous (uploads: yields to the server every 1,000 rows).
export function parseReport(input: ParseInput): ParseResult {
  const headers = resolveHeaders(input.grid.headers, input.kind, input.mapping);
  if (!headers.ok) return { ...BASE, status: "REJECTED", issues: [...headers.errors, ...headers.warnings] };
  return finishParse(input, headers.warnings, validateRows(input.grid.dataRows, headers.columns, { maxRows: input.maxRows }));
}

export async function parseReportAsync(input: ParseInput): Promise<ParseResult> {
  const headers = resolveHeaders(input.grid.headers, input.kind, input.mapping);
  if (!headers.ok) return { ...BASE, status: "REJECTED", issues: [...headers.errors, ...headers.warnings] };
  return finishParse(input, headers.warnings, await validateRowsAsync(input.grid.dataRows, headers.columns, { maxRows: input.maxRows }));
}

function finishParse(input: ParseInput, headerWarnings: EtapsIssue[], validated: ValidationResult): ParseResult {
  const base = BASE;
  const issues: EtapsIssue[] = [...headerWarnings, ...validated.issues];
  const stats = {
    rowsRead: validated.rowsRead,
    rowsRejected: validated.rowsRejected,
    blankRowsSkipped: validated.blankRowsSkipped,
    duplicatesIdentical: validated.duplicatesIdentical,
    duplicatesDifferent: validated.duplicatesDifferent,
  };
  if (validated.fileRejected) return { ...base, status: "REJECTED", issues, stats };

  const orderDates = validated.rows.map((r) => r.orderDate);
  const stampDay = filenameDate(input.filename);
  let window: WindowResult;
  let expectedDay: DateKey | null = null;
  let expectedWindow: ExpectedWindow | null = null;
  if (input.windowMode === "ROLLING") {
    window = checkRollingWindow({ orderDates, exportDay: stampDay ?? dailyExpectedDay(input.uploadedAt), confirmedEmpty: input.confirmedEmpty });
    expectedWindow = rollingWindowOf(window.daysFound) ?? weeklyWindowEndingOn(input.chosenDay ?? dailyExpectedDay(input.uploadedAt), 1);
  } else if (input.kind === "DAILY") {
    expectedDay = input.chosenDay ?? dailyExpectedDay(input.uploadedAt);
    window = checkDailyWindow({ orderDates, expectedDay, stampDay, confirmedEmpty: input.confirmedEmpty });
  } else {
    expectedWindow = input.chosenDay ? weeklyWindowEndingOn(input.chosenDay) : weeklyExpectedWindow(input.uploadedAt);
    window = checkWeeklyWindow({ orderDates, window: expectedWindow, stampDay });
  }
  issues.push(...window.issues);

  const hasWarning = issues.some((i) => i.severity === "WARNING");
  const status: ParseStatus = window.status === "OK" ? (hasWarning ? "ACCEPTED_WITH_WARNINGS" : "ACCEPTED") : window.status;
  return { status, rows: validated.rows, issues, forceable: window.forceable, expectedDay, expectedWindow, window, stats };
}
