import { faker } from "@faker-js/faker";
import bcrypt from "bcryptjs";
import type { PrismaClient } from "../src/generated/prisma/client";
import type { ProductModel, UserModel } from "../src/generated/prisma/models";
import { statusRules } from "./seed";
import { normalizePhone } from "../src/lib/phone";
import { assertNoStopListHistory } from "../src/lib/stop-list-guard";

// The seeded numbers are valid local-format mobiles; give them their E.164 identity too.
function localToE164(local: string): string | null {
  const result = normalizePhone(local);
  return result.status === "VALID" ? result.e164 : null;
}

// Deterministic dummy data for local development, standing in for the
// Shopify/CSV ingestion phases (spec §11A/§11B) until those are built.
// Re-running this is idempotent: it deletes and regenerates everything
// tagged `source: "SEED"` rather than upserting random records, which would
// drift on every run. Faker is seeded so the generated data itself is also
// stable between runs.

const FIRST_NAMES = [
  "Ahmed", "Ali", "Usman", "Bilal", "Hamza", "Zeeshan", "Imran", "Kamran",
  "Faisal", "Tariq", "Asad", "Waqas", "Saad", "Junaid", "Adeel", "Naveed",
  "Shahzad", "Rizwan", "Fahad", "Omar", "Ayesha", "Fatima", "Sana", "Mahnoor",
  "Hira", "Sadia", "Amna", "Rabia", "Nadia", "Zainab", "Maria", "Sobia",
  "Iqra", "Komal", "Sara", "Mehwish", "Farah", "Nida", "Bushra", "Uzma",
];

const LAST_NAMES = [
  "Khan", "Ahmed", "Ali", "Malik", "Butt", "Sheikh", "Chaudhry", "Raza",
  "Hussain", "Iqbal", "Qureshi", "Baig", "Mirza", "Farooq", "Javed",
  "Akhtar", "Siddiqui", "Abbasi", "Awan", "Gill",
];

const CITIES = [
  "Lahore", "Karachi", "Islamabad", "Rawalpindi", "Faisalabad", "Multan",
  "Peshawar", "Quetta", "Sialkot", "Gujranwala",
];

const PHONE_PREFIXES = ["0300", "0301", "0302", "0321", "0322", "0333", "0345", "0331"];

const PRODUCTS = [
  { name: "Weight Loss Oats", sku: "GK-OATS-001", price: 1200, category: "Oats" },
  { name: "Chia Seeds", sku: "GK-SEED-001", price: 800, category: "Seeds" },
  { name: "Flax Seeds", sku: "GK-SEED-002", price: 750, category: "Seeds" },
  { name: "Pumpkin Seeds", sku: "GK-SEED-003", price: 900, category: "Seeds" },
  { name: "Sunflower Seeds", sku: "GK-SEED-004", price: 700, category: "Seeds" },
  { name: "Weight Loss Bundle", sku: "GK-BNDL-001", price: 2500, category: "Bundles", isBundle: true },
  { name: "Healthy Diet Bundle", sku: "GK-BNDL-002", price: 2800, category: "Bundles", isBundle: true },
  { name: "Protein Bundle", sku: "GK-BNDL-003", price: 3200, category: "Bundles", isBundle: true },
  { name: "Almonds", sku: "GK-NUT-001", price: 1500, category: "Nuts" },
  { name: "Walnuts", sku: "GK-NUT-002", price: 1800, category: "Nuts" },
  { name: "Natural Peanut Butter", sku: "GK-SPRD-001", price: 950, category: "Spreads" },
  { name: "Organic Honey", sku: "GK-NAT-001", price: 1100, category: "Natural" },
  { name: "Granola", sku: "GK-BRKF-001", price: 1000, category: "Breakfast" },
  { name: "Detox Tea", sku: "GK-BEV-001", price: 650, category: "Beverages" },
  { name: "Multigrain Atta", sku: "GK-STPL-001", price: 1300, category: "Staples" },
];

const AGENTS = [
  { name: "Ali Raza", email: "ali.raza@grannis.kitchen" },
  { name: "Sara Ahmed", email: "sara.ahmed@grannis.kitchen" },
  { name: "Bilal Hussain", email: "bilal.hussain@grannis.kitchen" },
  { name: "Ayesha Malik", email: "ayesha.malik@grannis.kitchen" },
];

const CUSTOMER_COUNT = 200;
const DELIVERY_STATUSES = ["DELIVERED", "DELIVERED", "DELIVERED", "DELIVERED", "RETURNED", "COD_REFUSED"];

// Weighted order-count buckets so segments (spec §8) emerge naturally.
const ORDER_COUNT_BUCKETS: Array<{ weight: number; min: number; max: number }> = [
  { weight: 30, min: 1, max: 1 }, // New Customer
  { weight: 20, min: 2, max: 2 }, // Developing
  { weight: 20, min: 3, max: 4 }, // Regular
  { weight: 15, min: 5, max: 7 }, // Loyal
  { weight: 15, min: 8, max: 15 }, // VIP / Premium
];

// Weighted "days since last order" buckets so dormant/at-risk/lost customers
// exist alongside active ones (spec §8/§10).
const RECENCY_BUCKETS: Array<{ weight: number; min: number; max: number }> = [
  { weight: 35, min: 0, max: 30 }, // active
  { weight: 20, min: 35, max: 60 }, // at risk
  { weight: 25, min: 65, max: 120 }, // dormant
  { weight: 20, min: 130, max: 300 }, // lost
];

// Weighted calling-status mix so the seeded book of business looks like it
// has already been worked, not freshly imported.
const STATUS_WEIGHTS: Record<string, number> = {
  NO_ANSWER: 28,
  FOLLOW_UP: 14,
  ALREADY_USING: 14,
  BUSY: 10,
  DETAILS_ON_WHATSAPP: 8,
  ORDER_FROM_WEBSITE: 7,
  NOT_INTERESTED: 10,
  ORDERED: 6,
  DO_NOT_CALL_AGAIN: 3,
};

function weightedPick<T extends { weight: number }>(buckets: T[]): T {
  const total = buckets.reduce((sum, b) => sum + b.weight, 0);
  let roll = Math.random() * total;
  for (const bucket of buckets) {
    if (roll < bucket.weight) return bucket;
    roll -= bucket.weight;
  }
  return buckets[buckets.length - 1];
}

function weightedStatusKey(): string {
  const entries = Object.entries(STATUS_WEIGHTS);
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  let roll = Math.random() * total;
  for (const [key, weight] of entries) {
    if (roll < weight) return key;
    roll -= weight;
  }
  return entries[0][0];
}

function daysAgo(days: number): Date {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d;
}

function randomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export async function seedDummyData(prisma: PrismaClient) {
  faker.seed(42);

  // --- Products (idempotent upsert by sku) ---
  const products: ProductModel[] = [];
  for (const p of PRODUCTS) {
    products.push(
      await prisma.product.upsert({
        where: { sku: p.sku },
        update: { name: p.name, price: p.price, category: p.category, isBundle: p.isBundle ?? false },
        create: { name: p.name, sku: p.sku, price: p.price, category: p.category, isBundle: p.isBundle ?? false },
      })
    );
  }
  console.log(`Seeded ${products.length} products.`);

  // --- Agents (idempotent upsert by email) ---
  const agentPasswordHash = await bcrypt.hash("AgentPass123!", 12);
  const agents: UserModel[] = [];
  for (const a of AGENTS) {
    agents.push(
      await prisma.user.upsert({
        where: { email: a.email },
        update: { name: a.name },
        create: { name: a.name, email: a.email, passwordHash: agentPasswordHash, role: "AGENT" },
      })
    );
  }
  console.log(`Seeded ${agents.length} agents (password: AgentPass123!).`);

  // --- Customers + orders + order items (deterministic delete + recreate) ---
  await assertNoStopListHistory(prisma, "seed"); // never delete sample customers that have Stop list history; stops before anything is removed
  await prisma.campaignMember.deleteMany({ where: { customer: { source: "SEED" } } });
  await prisma.dailyAssignment.deleteMany({ where: { customer: { source: "SEED" } } });
  await prisma.callback.deleteMany({ where: { customer: { source: "SEED" } } });
  await prisma.callLog.deleteMany({ where: { customer: { source: "SEED" } } });
  await prisma.customerNote.deleteMany({ where: { customer: { source: "SEED" } } });
  await prisma.orderItem.deleteMany({ where: { order: { source: "SEED" } } });
  await prisma.order.deleteMany({ where: { source: "SEED" } });
  await prisma.customer.deleteMany({ where: { source: "SEED" } });

  const usedPhones = new Set<string>();

  for (let i = 0; i < CUSTOMER_COUNT; i++) {
    const firstName = faker.helpers.arrayElement(FIRST_NAMES);
    const lastName = faker.helpers.arrayElement(LAST_NAMES);
    const name = `${firstName} ${lastName}`;
    const city = faker.helpers.arrayElement(CITIES);

    let phone: string;
    do {
      const prefix = faker.helpers.arrayElement(PHONE_PREFIXES);
      phone = `${prefix}-${randomInt(1000000, 9999999)}`;
    } while (usedPhones.has(phone));
    usedPhones.add(phone);

    const orderBucket = weightedPick(ORDER_COUNT_BUCKETS);
    const orderCount = randomInt(orderBucket.min, orderBucket.max);
    const recencyBucket = weightedPick(RECENCY_BUCKETS);
    const daysSinceLastOrder = randomInt(recencyBucket.min, recencyBucket.max);
    const reorderCycleDays = randomInt(15, 50);

    const lastOrderDate = daysAgo(daysSinceLastOrder);
    const orderDates: Date[] = [lastOrderDate];
    for (let o = 1; o < orderCount; o++) {
      const prev = orderDates[orderDates.length - 1];
      const gap = Math.round(reorderCycleDays * (0.7 + Math.random() * 0.6));
      const next = new Date(prev);
      next.setDate(next.getDate() - gap);
      orderDates.push(next);
    }
    orderDates.reverse(); // oldest first

    const orders = orderDates.map((orderDate) => {
      const itemCount = randomInt(2, 4);
      const items = Array.from({ length: itemCount }, () => {
        const product = faker.helpers.arrayElement(products);
        const quantity = randomInt(1, 3);
        return { productId: product.id, quantity, unitPrice: product.price };
      });
      const totalAmount = items.reduce((sum, it) => sum + Number(it.unitPrice) * it.quantity, 0);
      return {
        orderDate,
        totalAmount,
        deliveryStatus: faker.helpers.arrayElement(DELIVERY_STATUSES),
        items: { create: items },
      };
    });

    const totalOrders = orders.length;
    const lifetimeValue = orders.reduce((sum, o) => sum + o.totalAmount, 0);
    const averageOrderValue = lifetimeValue / totalOrders;
    const firstOrderDate = orderDates[0];
    const averageReorderDays =
      totalOrders > 1
        ? Math.round(
            (lastOrderDate.getTime() - firstOrderDate.getTime()) / (totalOrders - 1) / (1000 * 60 * 60 * 24)
          )
        : null;
    const expectedReorderDate =
      averageReorderDays !== null
        ? new Date(lastOrderDate.getTime() + averageReorderDays * 24 * 60 * 60 * 1000)
        : null;
    const deliveredCount = orders.filter((o) => o.deliveryStatus === "DELIVERED").length;
    const deliverySuccessRate = Math.round((deliveredCount / totalOrders) * 100 * 100) / 100;

    const statusKey = weightedStatusKey();
    const rule = statusRules.find((r) => r.key === statusKey)!;
    const daysSinceLastCall = randomInt(0, rule.recontactDays ? rule.recontactDays * 2 : 30);
    const lastCallDate = daysAgo(daysSinceLastCall);
    const nextContactDate =
      rule.recontactDays !== null
        ? new Date(lastCallDate.getTime() + rule.recontactDays * 24 * 60 * 60 * 1000)
        : null;

    const assignedAgent = faker.helpers.maybe(() => faker.helpers.arrayElement(agents), { probability: 0.7 });

    await prisma.customer.create({
      data: {
        source: "SEED",
        name,
        phone,
        phoneE164: localToE164(phone),
        email: faker.internet.email({ firstName, lastName }).toLowerCase(),
        address: faker.location.streetAddress(),
        city,
        customerSince: new Date(firstOrderDate.getTime() - 1000 * 60 * 60 * 24 * randomInt(0, 3)),
        totalOrders,
        lifetimeValue,
        averageOrderValue,
        firstOrderDate,
        lastOrderDate,
        averageReorderDays,
        expectedReorderDate,
        currentStatusKey: statusKey,
        callingEligible: rule.isCallingEligible,
        blacklisted: rule.isBlacklist,
        assignedAgentId: assignedAgent?.id,
        lastCallDate,
        lastCallOutcome: statusKey,
        nextContactDate,
        attemptCount: randomInt(1, 6),
        deliverySuccessRate,
        orders: { create: orders },
      },
    });

    if ((i + 1) % 50 === 0) console.log(`  ...${i + 1}/${CUSTOMER_COUNT} customers seeded`);
  }

  console.log(`Seeded ${CUSTOMER_COUNT} dummy customers with orders.`);
}
