-- M3: phone identity in E.164 form (docs/PLAN.md sections 3.4 and 4).
-- ADDITIVE ONLY: new enum, new columns, new table, new indexes. The only data
-- written is into the NEW columns / NEW table. No existing value is changed.

-- CreateEnum
CREATE TYPE "PhoneStatus" AS ENUM ('VALID', 'INVALID');

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "phoneE164" TEXT,
ADD COLUMN     "phoneIssue" TEXT,
ADD COLUMN     "phoneStatus" "PhoneStatus" NOT NULL DEFAULT 'VALID';

-- CreateTable
CREATE TABLE "PhoneConflict" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "keptCustomerId" TEXT NOT NULL,
    "phoneE164" TEXT NOT NULL,
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedNote" TEXT,

    CONSTRAINT "PhoneConflict_pkey" PRIMARY KEY ("id")
);

-- Backfill (new columns only). Same rule as src/lib/phone.ts for stored values:
-- 03XXXXXXXXX (11 digits) or 923XXXXXXXXX (12 digits) is a valid mobile; anything
-- else is marked INVALID with a reason and its E.164 left empty. "phone" is not touched.
UPDATE "Customer" AS c
SET
  "phoneE164" = CASE
    WHEN d.digits ~ '^03[0-9]{9}$' THEN '+92' || substr(d.digits, 2)
    WHEN d.digits ~ '^923[0-9]{9}$' THEN '+' || d.digits
    ELSE NULL
  END,
  "phoneStatus" = CASE
    WHEN d.digits ~ '^03[0-9]{9}$' OR d.digits ~ '^923[0-9]{9}$' THEN 'VALID'::"PhoneStatus"
    ELSE 'INVALID'::"PhoneStatus"
  END,
  "phoneIssue" = CASE
    WHEN d.digits ~ '^03[0-9]{9}$' OR d.digits ~ '^923[0-9]{9}$' THEN NULL
    WHEN d.digits = '' THEN 'EMPTY'
    WHEN length(d.digits) < 10 THEN 'TOO_SHORT'
    WHEN length(d.digits) > 12 THEN 'TOO_LONG'
    ELSE 'NOT_MOBILE'
  END
FROM (
  SELECT "id", regexp_replace("phone", '\D', '', 'g') AS digits
  FROM "Customer"
) AS d
WHERE c."id" = d."id";

-- Collisions: if two customers normalise to the same E.164 number, the OLDEST keeps it
-- and the others are recorded for the manager. Nobody is merged, changed or removed.
INSERT INTO "PhoneConflict" ("id", "customerId", "keptCustomerId", "phoneE164")
SELECT 'pc_' || r."id", r."id", r."kept", r."phoneE164"
FROM (
  SELECT
    "id",
    "phoneE164",
    first_value("id") OVER w AS "kept",
    row_number() OVER w AS rn
  FROM "Customer"
  WHERE "phoneE164" IS NOT NULL
  WINDOW w AS (PARTITION BY "phoneE164" ORDER BY "createdAt", "id")
) AS r
WHERE r.rn > 1;

UPDATE "Customer" AS c
SET "phoneE164" = NULL,
    "phoneStatus" = 'INVALID'::"PhoneStatus",
    "phoneIssue" = 'DUPLICATE_OF_ANOTHER_CUSTOMER'
FROM "PhoneConflict" AS p
WHERE p."customerId" = c."id";

-- CreateIndex
CREATE UNIQUE INDEX "PhoneConflict_customerId_key" ON "PhoneConflict"("customerId");

-- CreateIndex
CREATE INDEX "PhoneConflict_keptCustomerId_idx" ON "PhoneConflict"("keptCustomerId");

-- CreateIndex (safe: collisions were set aside above)
CREATE UNIQUE INDEX "Customer_phoneE164_key" ON "Customer"("phoneE164");

-- CreateIndex
CREATE INDEX "Customer_phoneStatus_idx" ON "Customer"("phoneStatus");
