"use server";

import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";
import { CSV_MAX_FILE_BYTES, CSV_MAX_ROWS, parseCustomerCsv, type CsvRow, type InvalidRow } from "@/lib/csv-import";

const LOOKUP_CHUNK = 500;

export type ImportSummary = {
  totalProcessed: number;
  newCustomers: number;
  updatedCustomers: number;
  duplicatesSkipped: number;
  invalidRecords: number;
  invalidRows: InvalidRow[];
  // Numbers accepted after Excel dropped the leading 0 (flagged for the manager).
  repairedPhones: number;
};

export type ImportState = { summary?: ImportSummary; error?: string } | undefined;

type ExistingCustomer = { id: string; phone: string; phoneE164: string | null; email: string | null; address: string | null; city: string | null };

export async function importCustomersCsv(_state: ImportState, formData: FormData): Promise<ImportState> {
  const session = await requireRole("ADMIN");

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Choose a CSV file to upload." };
  }
  if (file.size > CSV_MAX_FILE_BYTES) {
    return { error: `The file is too large (${(file.size / 1024 / 1024).toFixed(1)} MB). The limit is ${CSV_MAX_FILE_BYTES / 1024 / 1024} MB.` };
  }

  let parsed;
  try {
    parsed = parseCustomerCsv(await file.text(), { maxRows: CSV_MAX_ROWS });
  } catch {
    return { error: "The file could not be read as a CSV. Check that it is a plain CSV with a header row." };
  }
  if (parsed.tooManyRows) {
    return { error: `The file has more than ${CSV_MAX_ROWS.toLocaleString("en-US")} rows. Split it into smaller files.` };
  }
  const { valid, invalid, duplicatesInFile } = parsed;

  // One lookup per chunk of rows (not per row), and one transaction for all writes,
  // so a failure part-way leaves nothing half-imported.
  const counts = await prisma.$transaction(
    async (tx) => {
      let newCustomers = 0;
      let updatedCustomers = 0;

      for (let start = 0; start < valid.length; start += LOOKUP_CHUNK) {
        const chunk = valid.slice(start, start + LOOKUP_CHUNK);

        // Identity is the E.164 number; the local form is checked too so customers
        // stored before the E.164 column existed still match.
        const existingRows: ExistingCustomer[] = await tx.customer.findMany({
          where: { OR: [{ phoneE164: { in: chunk.map((r) => r.phoneE164) } }, { phone: { in: chunk.map((r) => r.phone) } }] },
          select: { id: true, phone: true, phoneE164: true, email: true, address: true, city: true },
        });
        const byE164 = new Map(existingRows.filter((c) => c.phoneE164).map((c) => [c.phoneE164 as string, c]));
        const byPhone = new Map(existingRows.map((c) => [c.phone, c]));

        const toCreate: Prisma.CustomerCreateManyInput[] = [];
        for (const row of chunk) {
          const existing = byE164.get(row.phoneE164) ?? byPhone.get(row.phone);
          if (existing) {
            await updateExisting(tx, existing, row);
            updatedCustomers += 1;
          } else {
            toCreate.push({
              source: "CSV",
              name: row.name,
              phone: row.phone,
              phoneE164: row.phoneE164,
              phoneStatus: "VALID",
              phoneIssue: row.phoneRepaired ? "REPAIRED_LEADING_ZERO" : null,
              email: row.email,
              address: row.address,
              city: row.city,
              currentStatusKey: "NEW",
              callingEligible: true,
              nextContactDate: new Date(),
            });
          }
        }
        if (toCreate.length > 0) {
          const created = await tx.customer.createMany({ data: toCreate, skipDuplicates: true });
          newCustomers += created.count;
        }
      }
      return { newCustomers, updatedCustomers };
    },
    { timeout: 120_000 }
  );

  const summary: ImportSummary = {
    totalProcessed: valid.length + invalid.length + duplicatesInFile,
    newCustomers: counts.newCustomers,
    updatedCustomers: counts.updatedCustomers,
    duplicatesSkipped: duplicatesInFile,
    invalidRecords: invalid.length,
    invalidRows: invalid.slice(0, 20),
    repairedPhones: valid.filter((row) => row.phoneRepaired).length,
  };

  await prisma.auditLog.create({
    data: {
      actorId: session.user.id,
      action: "CSV_IMPORT",
      targetType: "Customer",
      metadata: summary,
    },
  });

  return { summary };
}

// Shopify remains the preferred source for commerce data (spec §11B);
// CSV here only ever touches contact fields, never order-derived metrics.
async function updateExisting(tx: Prisma.TransactionClient, existing: ExistingCustomer, row: CsvRow) {
  await tx.customer.update({
    where: { id: existing.id },
    data: {
      name: row.name,
      email: row.email ?? existing.email,
      address: row.address ?? existing.address,
      city: row.city ?? existing.city,
    },
  });
}
