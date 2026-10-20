import bcrypt from "bcryptjs";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { seedDummyData } from "./seed-dummy-data";
import { recomputeAllCustomerScores } from "../src/lib/customer-scoring";
import { DEFAULT_SEGMENT_THRESHOLDS } from "../src/lib/scoring";
import { assertSafeDatabaseUrl } from "../src/lib/db-guard";

// This script overwrites status rules and settings and inserts demo data and
// demo users. It must only ever run against a database on this computer.
assertSafeDatabaseUrl(process.env.DATABASE_URL, { requireUrl: true });

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
const prisma = new PrismaClient({ adapter });

// Grannis Kitchen defaults from spec section 3 (Customer Call Statuses &
// Recontact Rules). Admins can edit these later in Settings.
export const statusRules = [
  // Default status for any customer added to the CRM (CSV import, manual
  // add) who hasn't been called yet — distinct from "No Answer", which
  // means a call was attempted and nobody picked up.
  { key: "NEW", label: "New in CRM", recontactDays: 0, isBlacklist: false, isCallingEligible: true, sortOrder: 0 },
  { key: "NOT_INTERESTED", label: "Not Interested", recontactDays: null, isBlacklist: false, isCallingEligible: false, sortOrder: 1 },
  { key: "ALREADY_USING", label: "Already Using", recontactDays: 20, isBlacklist: false, isCallingEligible: true, sortOrder: 2 },
  { key: "NO_ANSWER", label: "No Answer", recontactDays: 7, isBlacklist: false, isCallingEligible: true, sortOrder: 3 },
  { key: "BUSY", label: "Busy", recontactDays: 3, isBlacklist: false, isCallingEligible: true, sortOrder: 4 },
  { key: "FOLLOW_UP", label: "Follow Up", recontactDays: 2, isBlacklist: false, isCallingEligible: true, sortOrder: 5 },
  { key: "DETAILS_ON_WHATSAPP", label: "Details on WhatsApp", recontactDays: 30, isBlacklist: false, isCallingEligible: true, sortOrder: 6 },
  { key: "ORDER_FROM_WEBSITE", label: "Order From Website", recontactDays: 30, isBlacklist: false, isCallingEligible: true, sortOrder: 7 },
  { key: "DO_NOT_CALL_AGAIN", label: "Do Not Call Again", recontactDays: null, isBlacklist: true, isCallingEligible: false, sortOrder: 8 },
  // Converted customers come back into the queue after 30 days for reorder
  // follow-up (spec §3: "Calculated from reorder pattern" — 30 days is the
  // configurable default until per-customer reorder-cycle prediction feeds
  // this directly; admins can tune it in Settings).
  { key: "ORDERED", label: "Ordered / Converted", recontactDays: 30, isBlacklist: false, isCallingEligible: true, sortOrder: 9 },
];

// Default operational settings (spec sections 5, 6 & 8).
const settings = [
  { key: "DAILY_LEAD_TARGET_PER_AGENT", value: 130 },
  {
    key: "DAILY_LEAD_MIX_DEFAULTS",
    value: {
      REORDER_HIGH_VALUE: 20,
      FOLLOW_UP: 15,
      NO_ANSWER: 20,
      BUSY: 10,
      ALREADY_USING: 15,
      WHATSAPP_DETAILS: 10,
      WEBSITE_ORDER_OPPORTUNITY: 10,
      DORMANT_REACTIVATION: 15,
      OTHER_ELIGIBLE: 15,
    },
  },
  { key: "SEGMENT_THRESHOLDS", value: DEFAULT_SEGMENT_THRESHOLDS },
];

async function main() {
  for (const rule of statusRules) {
    await prisma.statusRule.upsert({
      where: { key: rule.key },
      update: rule,
      create: rule,
    });
  }

  for (const setting of settings) {
    await prisma.setting.upsert({
      where: { key: setting.key },
      update: { value: setting.value },
      create: setting,
    });
  }

  const adminEmail = process.env.SEED_ADMIN_EMAIL;
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;

  if (adminEmail && adminPassword) {
    const passwordHash = await bcrypt.hash(adminPassword, 12);
    await prisma.user.upsert({
      where: { email: adminEmail },
      update: {},
      create: {
        name: "Admin",
        email: adminEmail,
        passwordHash,
        role: "ADMIN",
      },
    });
    console.log(`Seeded admin user: ${adminEmail}`);
  } else {
    console.warn("SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set — skipping admin bootstrap.");
  }

  console.log(`Seeded ${statusRules.length} status rules and ${settings.length} settings.`);

  await seedDummyData(prisma);

  const scored = await recomputeAllCustomerScores(prisma);
  console.log(`Recomputed segment/priority score for ${scored} customers.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
