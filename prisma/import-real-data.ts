// One-time migration: replaces all dummy (source: SEED) data with real
// customer/order/product data parsed from cust.xlsx (a Grannis Kitchen
// order-dispatch export), and removes the dummy agents. Run once via:
//   npx tsx prisma/import-real-data.ts
//
// This is NOT part of the running app — it's a data migration script, kept
// here for reference/re-run if ever needed against a fresh export.

import { readFileSync } from "fs";
import path from "path";
import XLSX from "xlsx";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { normalizePhone } from "../src/lib/csv-import";
import { computeSegment, computePriorityScore, DEFAULT_SEGMENT_THRESHOLDS } from "../src/lib/scoring";
import { assertSafeDatabaseUrl } from "../src/lib/db-guard";
import { assertNoStopListHistory } from "../src/lib/stop-list-guard";

// This script DELETES every customer, order, call and agent before importing.
// It must only ever run against a database on this computer.
assertSafeDatabaseUrl(process.env.DATABASE_URL, { requireUrl: true });

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
const prisma = new PrismaClient({ adapter });

const XLSX_PATH = path.join(__dirname, "..", "cust.xlsx");

// ---------- 1. Parse the spreadsheet ----------

type RawRow = {
  invoiceNo: string;
  createdAt: Date | null;
  customerName: string;
  contact: string;
  productCell: string;
  finalTotal: number;
  totalBeforeTax: number;
  status: string;
  shippingStatus: string;
};

function parseDate(s: unknown): Date | null {
  if (typeof s !== "string") return null;
  const m = s.match(/^(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2})/);
  if (!m) return null;
  const [, dd, mm, yyyy, hh, min] = m;
  return new Date(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(min));
}

function readRawRows(): RawRow[] {
  const wb = XLSX.readFile(XLSX_PATH);
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const raw: unknown[][] = XLSX.utils.sheet_to_json(sheet, { defval: null, header: 1 });
  const headers = raw[1] as string[];
  const col = (name: string) => headers.indexOf(name);

  const iInvoice = col("Invoice No");
  const iCreated = col("Created At");
  const iName = col("Customer Name");
  const iContact = col("Contact");
  const iProduct = col("Product Name");
  const iFinalTotal = col("Final Total");
  const iTotalBeforeTax = col("Total Before Tax");
  const iStatus = col("Status");
  const iShippingStatus = col("Shipping Status");

  const out: RawRow[] = [];
  for (const r of raw.slice(2)) {
    if (!r || !r[iInvoice]) continue;
    out.push({
      invoiceNo: String(r[iInvoice]),
      createdAt: parseDate(r[iCreated]),
      customerName: String(r[iName] ?? "").trim(),
      contact: String(r[iContact] ?? "").trim(),
      productCell: String(r[iProduct] ?? "").trim(),
      finalTotal: Number(r[iFinalTotal]) || 0,
      totalBeforeTax: Number(r[iTotalBeforeTax]) || 0,
      status: String(r[iStatus] ?? ""),
      shippingStatus: String(r[iShippingStatus] ?? ""),
    });
  }
  return out;
}

// ---------- 2. Tokenize the Product Name cell ----------

type ProductToken = { sku: string; name: string };

const MARKER_RE = /-(\d{3,4})-(\d{1,2})(?=\s|$)/g;

function slugifyForSku(text: string): string {
  return (
    "CUSTOM-" +
    text
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
  );
}

function tokenizeProductCell(cell: string): ProductToken[] {
  const markers = [...cell.matchAll(MARKER_RE)];
  if (markers.length === 0) {
    // Freeform entry (no structured code) — treat the whole cell as one
    // custom product so nothing from the source file is silently dropped.
    return [{ sku: slugifyForSku(cell), name: cell }];
  }
  const tokens: ProductToken[] = [];
  let cursor = 0;
  for (const m of markers) {
    const name = cell.slice(cursor, m.index).trim();
    if (name) tokens.push({ sku: `${m[1]}-${m[2]}`, name });
    cursor = m.index + m[0].length;
  }
  return tokens;
}

function cleanCustomerName(raw: string): string {
  return raw
    .replace(/[-.]{2,}/g, "") // trailing "-----" / "....." decorations
    .replace(/\s+/g, " ")
    .trim() || "Unknown";
}

function categorizeProduct(name: string): string {
  const n = name.toLowerCase();
  if (/bundle|kit|dawat/.test(n)) return "Bundles";
  if (/oats/.test(n)) return "Oats";
  if (/seeds?\b/.test(n)) return "Seeds";
  if (/pickle|achar/.test(n)) return "Pickles";
  if (/tea|qahwa/.test(n)) return "Beverages";
  if (/roti/.test(n)) return "Roti";
  if (/masala|powder|qorma|kabab|karahi|biryani|tikka|qeema|nihari|paya|cumin|cardamom|cinnamon|clove|pepper|salt|haldi|turmeric|chilli|cardamon|coriander/.test(n))
    return "Spices & Masalas";
  return "Other";
}

function isBundleProduct(name: string): boolean {
  return /bundle|kit|dawat/i.test(name);
}

// ---------- 3. Build the product catalog ----------

type ProductRecord = {
  id: string;
  sku: string;
  name: string;
  price: number;
  category: string;
  isBundle: boolean;
};

function buildProductCatalog(rows: RawRow[]): Map<string, ProductRecord> {
  const nameCounts = new Map<string, Map<string, number>>(); // sku -> name -> count
  const singleItemPrices = new Map<string, number[]>(); // sku -> prices
  const multiItemFallback = new Map<string, number[]>(); // sku -> per-item estimate

  for (const row of rows) {
    const tokens = tokenizeProductCell(row.productCell);
    for (const t of tokens) {
      if (!nameCounts.has(t.sku)) nameCounts.set(t.sku, new Map());
      const nc = nameCounts.get(t.sku)!;
      nc.set(t.name, (nc.get(t.name) ?? 0) + 1);
    }
    if (tokens.length === 1) {
      const sku = tokens[0].sku;
      if (!singleItemPrices.has(sku)) singleItemPrices.set(sku, []);
      singleItemPrices.get(sku)!.push(row.totalBeforeTax);
    } else if (tokens.length > 1) {
      const perItem = row.totalBeforeTax / tokens.length;
      for (const t of tokens) {
        if (!multiItemFallback.has(t.sku)) multiItemFallback.set(t.sku, []);
        multiItemFallback.get(t.sku)!.push(perItem);
      }
    }
  }

  function mode(arr: number[]): number {
    const counts = new Map<number, number>();
    for (const v of arr) counts.set(v, (counts.get(v) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  }
  function average(arr: number[]): number {
    return arr.reduce((s, v) => s + v, 0) / arr.length;
  }

  const catalog = new Map<string, ProductRecord>();
  for (const [sku, nc] of nameCounts.entries()) {
    const canonicalName = [...nc.entries()].sort((a, b) => b[1] - a[1])[0][0];
    let price: number;
    if (singleItemPrices.has(sku)) {
      price = mode(singleItemPrices.get(sku)!);
    } else if (multiItemFallback.has(sku)) {
      price = Math.round(average(multiItemFallback.get(sku)!));
    } else {
      price = 0;
    }
    catalog.set(sku, {
      id: crypto.randomUUID(),
      sku,
      name: canonicalName,
      price,
      category: categorizeProduct(canonicalName),
      isBundle: isBundleProduct(canonicalName),
    });
  }
  return catalog;
}

// ---------- 4. Aggregate customers + orders ----------

type AggOrder = {
  id: string;
  invoiceNo: string;
  orderDate: Date;
  totalAmount: number;
  deliveryStatus: string;
  items: { sku: string; quantity: number }[];
};

type AggCustomer = {
  id: string;
  name: string;
  phone: string;
  orders: AggOrder[];
};

function mapShippingStatus(s: string): string {
  const v = s.toLowerCase();
  if (v === "delivered") return "DELIVERED";
  if (v === "returned") return "RETURNED";
  if (v === "dispatched") return "DISPATCHED";
  return s ? s.toUpperCase() : "UNKNOWN";
}

function aggregateCustomers(rows: RawRow[]): { customers: Map<string, AggCustomer>; skippedInvalidPhone: number; skippedDraft: number } {
  const customers = new Map<string, AggCustomer>();
  const nameFrequency = new Map<string, Map<string, number>>(); // phone -> name -> count
  let skippedInvalidPhone = 0;
  let skippedDraft = 0;

  for (const row of rows) {
    if (row.status !== "final") {
      skippedDraft++;
      continue;
    }
    const phone = normalizePhone(row.contact);
    if (!phone) {
      skippedInvalidPhone++;
      continue;
    }

    if (!customers.has(phone)) {
      customers.set(phone, { id: crypto.randomUUID(), name: "", phone, orders: [] });
    }
    const customer = customers.get(phone)!;

    const cleanedName = cleanCustomerName(row.customerName);
    if (!nameFrequency.has(phone)) nameFrequency.set(phone, new Map());
    const nf = nameFrequency.get(phone)!;
    nf.set(cleanedName, (nf.get(cleanedName) ?? 0) + 1);

    const tokens = tokenizeProductCell(row.productCell);
    customer.orders.push({
      id: crypto.randomUUID(),
      invoiceNo: row.invoiceNo,
      orderDate: row.createdAt ?? new Date(),
      totalAmount: row.finalTotal,
      deliveryStatus: mapShippingStatus(row.shippingStatus),
      items: tokens.map((t) => ({ sku: t.sku, quantity: 1 })),
    });
  }

  for (const [phone, customer] of customers.entries()) {
    const nf = nameFrequency.get(phone)!;
    customer.name = [...nf.entries()].sort((a, b) => b[1] - a[1])[0][0];
    customer.orders.sort((a, b) => a.orderDate.getTime() - b.orderDate.getTime());
  }

  return { customers, skippedInvalidPhone, skippedDraft };
}

// ---------- 5. Compute per-customer aggregates + score ----------

type CustomerRow = {
  id: string;
  source: "CSV";
  name: string;
  phone: string;
  customerSince: Date;
  totalOrders: number;
  lifetimeValue: number;
  averageOrderValue: number;
  firstOrderDate: Date;
  lastOrderDate: Date;
  averageReorderDays: number | null;
  expectedReorderDate: Date | null;
  currentStatusKey: string;
  callingEligible: boolean;
  blacklisted: boolean;
  segment: string;
  priorityScore: number;
  nextContactDate: Date;
  attemptCount: number;
  deliverySuccessRate: number;
};

function buildCustomerRow(agg: AggCustomer, now: Date): CustomerRow {
  const totalOrders = agg.orders.length;
  const lifetimeValue = agg.orders.reduce((s, o) => s + o.totalAmount, 0);
  const averageOrderValue = lifetimeValue / totalOrders;
  const firstOrderDate = agg.orders[0].orderDate;
  const lastOrderDate = agg.orders[totalOrders - 1].orderDate;
  const averageReorderDays =
    totalOrders > 1
      ? Math.round((lastOrderDate.getTime() - firstOrderDate.getTime()) / (totalOrders - 1) / 86_400_000)
      : null;
  const expectedReorderDate =
    averageReorderDays !== null ? new Date(lastOrderDate.getTime() + averageReorderDays * 86_400_000) : null;
  const deliveredCount = agg.orders.filter((o) => o.deliveryStatus === "DELIVERED").length;
  const deliverySuccessRate = Math.round((deliveredCount / totalOrders) * 10000) / 100;

  const scoreInput = {
    totalOrders,
    lifetimeValue,
    lastOrderDate,
    averageReorderDays,
  };

  return {
    id: agg.id,
    source: "CSV",
    name: agg.name,
    phone: agg.phone,
    customerSince: firstOrderDate,
    totalOrders,
    lifetimeValue,
    averageOrderValue,
    firstOrderDate,
    lastOrderDate,
    averageReorderDays,
    expectedReorderDate,
    currentStatusKey: "NO_ANSWER",
    callingEligible: true,
    blacklisted: false,
    segment: computeSegment(scoreInput, DEFAULT_SEGMENT_THRESHOLDS),
    priorityScore: computePriorityScore(scoreInput),
    nextContactDate: now,
    attemptCount: 0,
    deliverySuccessRate,
  };
}

// ---------- 6. Chunked bulk insert helper ----------

async function insertChunked<T>(label: string, rows: T[], chunkSize: number, insert: (chunk: T[]) => Promise<unknown>) {
  let inserted = 0;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    await insert(chunk);
    inserted += chunk.length;
    if (inserted % (chunkSize * 4) === 0 || inserted === rows.length) {
      console.log(`  ${label}: ${inserted}/${rows.length}`);
    }
  }
}

// ---------- 7. Clean out dummy data ----------

async function wipeDummyData() {
  console.log("Wiping dummy data...");
  await assertNoStopListHistory(prisma, "all"); // never delete customers with Stop list history; stops before anything is removed

  const dummyAgents = await prisma.user.findMany({ where: { role: "AGENT" }, select: { id: true } });
  const dummyAgentIds = dummyAgents.map((a) => a.id);

  await prisma.callLog.deleteMany({});
  await prisma.callback.deleteMany({});
  await prisma.dailyAssignment.deleteMany({});
  await prisma.campaignMember.deleteMany({});
  await prisma.customerNote.deleteMany({});
  await prisma.orderItem.deleteMany({});
  await prisma.order.deleteMany({});
  await prisma.customer.deleteMany({});
  await prisma.product.deleteMany({});

  if (dummyAgentIds.length > 0) {
    await prisma.auditLog.deleteMany({ where: { actorId: { in: dummyAgentIds } } });
    await prisma.user.deleteMany({ where: { id: { in: dummyAgentIds } } });
  }

  console.log(`  removed ${dummyAgentIds.length} dummy agents and all dummy customers/orders/products.`);
}

// ---------- main ----------

async function main() {
  console.log("Reading", XLSX_PATH);
  const text = readFileSync(XLSX_PATH); // just to assert the file exists with a clear error otherwise
  void text;

  let rows = readRawRows();
  console.log(`Parsed ${rows.length} raw rows from the spreadsheet.`);

  const limit = process.env.IMPORT_LIMIT ? Number(process.env.IMPORT_LIMIT) : null;
  if (limit) {
    rows = rows.slice(0, limit);
    console.log(`IMPORT_LIMIT set — using first ${rows.length} rows only (dry run).`);
  }

  const catalog = buildProductCatalog(rows);
  console.log(`Built product catalog: ${catalog.size} distinct SKUs.`);

  const { customers, skippedInvalidPhone, skippedDraft } = aggregateCustomers(rows);
  console.log(
    `Aggregated ${customers.size} customers (skipped ${skippedDraft} draft rows, ${skippedInvalidPhone} invalid-phone rows).`
  );

  const now = new Date();
  const customerRows: CustomerRow[] = [];
  const orderRows: { id: string; customerId: string; orderDate: Date; totalAmount: number; deliveryStatus: string; source: "CSV" }[] = [];
  const orderItemRows: { id: string; orderId: string; productId: string; quantity: number; unitPrice: number }[] = [];

  for (const agg of customers.values()) {
    customerRows.push(buildCustomerRow(agg, now));
    for (const order of agg.orders) {
      orderRows.push({
        id: order.id,
        customerId: agg.id,
        orderDate: order.orderDate,
        totalAmount: order.totalAmount,
        deliveryStatus: order.deliveryStatus,
        source: "CSV",
      });
      for (const item of order.items) {
        const product = catalog.get(item.sku);
        if (!product) continue;
        orderItemRows.push({
          id: crypto.randomUUID(),
          orderId: order.id,
          productId: product.id,
          quantity: item.quantity,
          unitPrice: product.price,
        });
      }
    }
  }

  console.log(`Prepared ${customerRows.length} customers, ${orderRows.length} orders, ${orderItemRows.length} order items.`);

  await wipeDummyData();

  console.log("Inserting products...");
  await prisma.product.createMany({
    data: [...catalog.values()].map((p) => ({
      id: p.id,
      name: p.name,
      sku: p.sku,
      price: p.price,
      category: p.category,
      isBundle: p.isBundle,
    })),
  });
  console.log(`  inserted ${catalog.size} products.`);

  console.log("Inserting customers...");
  await insertChunked("customers", customerRows, 2000, (chunk) => prisma.customer.createMany({ data: chunk }));

  console.log("Inserting orders...");
  await insertChunked("orders", orderRows, 5000, (chunk) => prisma.order.createMany({ data: chunk }));

  console.log("Inserting order items...");
  await insertChunked("order items", orderItemRows, 5000, (chunk) => prisma.orderItem.createMany({ data: chunk }));

  // ---- summary ----
  const segmentCounts = new Map<string, number>();
  for (const c of customerRows) segmentCounts.set(c.segment, (segmentCounts.get(c.segment) ?? 0) + 1);

  console.log("\n=== Import summary ===");
  console.log("Products:", catalog.size);
  console.log("Customers:", customerRows.length);
  console.log("Orders:", orderRows.length);
  console.log("Order items:", orderItemRows.length);
  console.log("Segment distribution:", Object.fromEntries(segmentCounts));
  console.log(
    "Total lifetime value across all customers: Rs.",
    Math.round(customerRows.reduce((s, c) => s + c.lifetimeValue, 0)).toLocaleString()
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
