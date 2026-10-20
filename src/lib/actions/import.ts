"use server";

import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";
import { parseCustomerCsv, type InvalidRow } from "@/lib/csv-import";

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

export async function importCustomersCsv(_state: ImportState, formData: FormData): Promise<ImportState> {
  const session = await requireRole("ADMIN");

  const file = formData.get("file") as File | null;
  if (!file || file.size === 0) {
    return { error: "Choose a CSV file to upload." };
  }

  const text = await file.text();
  const { valid, invalid, duplicatesInFile } = parseCustomerCsv(text);

  let newCustomers = 0;
  let updatedCustomers = 0;

  for (const row of valid) {
    // Identity is the E.164 number; the local form is checked too so customers
    // stored before the E.164 column existed still match.
    const existing = await prisma.customer.findFirst({
      where: { OR: [{ phoneE164: row.phoneE164 }, { phone: row.phone }] },
    });

    if (existing) {
      // Shopify remains the preferred source for commerce data (spec §11B);
      // CSV here only ever touches contact fields, never order-derived metrics.
      await prisma.customer.update({
        where: { id: existing.id },
        data: {
          name: row.name,
          email: row.email ?? existing.email,
          address: row.address ?? existing.address,
          city: row.city ?? existing.city,
        },
      });
      updatedCustomers += 1;
    } else {
      await prisma.customer.create({
        data: {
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
        },
      });
      newCustomers += 1;
    }
  }

  const summary: ImportSummary = {
    totalProcessed: valid.length + invalid.length + duplicatesInFile,
    newCustomers,
    updatedCustomers,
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
