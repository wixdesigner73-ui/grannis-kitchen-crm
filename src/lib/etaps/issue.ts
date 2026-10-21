// A problem found while checking an etaps report. Plain data, so the upload screen (T8) can show
// it and ReportRowIssue can store it.

export type IssueSeverity = "ERROR" | "WARNING";

export type EtapsIssue = {
  severity: IssueSeverity;
  code: string;
  message: string;
  rowNumber?: number; // the row number as the manager sees it in Excel (header = row 1)
  field?: string;
};

export const issue = (severity: IssueSeverity, code: string, message: string, extra: { rowNumber?: number; field?: string } = {}): EtapsIssue => ({
  severity,
  code,
  message,
  ...extra,
});
