// Builds the daily WhatsApp file from a layout and the batch rows. Pure for CSV; the XLSX writer is async (exceljs).
// Phone columns are written exactly as generated (a leading + must stay); every other cell that starts with = + - @ is
// defused so Excel cannot run it as a formula.

import ExcelJS from "exceljs";
import { csvCell } from "@/lib/rules/stop-list";
import { PHONE_SOURCES, renderRow, type MessageFields, type WhatsappLayout } from "@/lib/whatsapp/layout";

const quoteIfNeeded = (text: string) => (/[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

export function buildCsv(layout: WhatsappLayout, rows: readonly MessageFields[]): string {
  const header = layout.columns.map((c) => csvCell(c.header)).join(",");
  const lines = [header];
  for (const row of rows) {
    lines.push(renderRow(layout, row).map((value, i) => (PHONE_SOURCES.has(layout.columns[i].source) ? quoteIfNeeded(value) : csvCell(value))).join(","));
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}

export async function buildXlsx(layout: WhatsappLayout, rows: readonly MessageFields[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("WhatsApp");
  ws.addRow(layout.columns.map((c) => c.header));
  for (const row of rows) {
    const cells = renderRow(layout, row).map((value, i) => (PHONE_SOURCES.has(layout.columns[i].source) ? value : value.replace(/^([=+\-@])/, "'$1")));
    ws.addRow(cells);
  }
  // keep phone numbers as text so Excel never turns +92... into a number
  layout.columns.forEach((c, i) => {
    if (PHONE_SOURCES.has(c.source)) ws.getColumn(i + 1).numFmt = "@";
  });
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

export const fileNameFor = (forDate: string, format: "CSV" | "XLSX") => `whatsapp-${forDate}.${format === "CSV" ? "csv" : "xlsx"}`;
