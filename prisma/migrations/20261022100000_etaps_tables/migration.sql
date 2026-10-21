-- M4: etaps ledger tables. New enums, new tables, their indexes and foreign keys, and seed rows
-- in the NEW tables only. Nothing existing is touched.

-- CreateEnum
CREATE TYPE "OrderChannel" AS ENUM ('WEBSITE', 'CALL', 'CSR', 'WHATSAPP', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "OrderState" AS ENUM ('OPEN', 'SHIPPED', 'DELIVERED', 'RETURNED', 'CANCELLED', 'UNMAPPED');

-- CreateEnum
CREATE TYPE "ReportKind" AS ENUM ('DAILY', 'WEEKLY');

-- CreateEnum
CREATE TYPE "UploadStatus" AS ENUM ('ACCEPTED', 'ACCEPTED_WITH_WARNINGS', 'REJECTED');

-- CreateEnum
CREATE TYPE "EtapsRole" AS ENUM ('WEBSITE', 'CALL_AGENT', 'CSR', 'WHATSAPP_OPERATOR', 'OTHER', 'IGNORED');

-- CreateTable
CREATE TABLE "ReportUpload" (
    "id" TEXT NOT NULL,
    "kind" "ReportKind" NOT NULL,
    "status" "UploadStatus" NOT NULL,
    "filename" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "fileStampAt" TIMESTAMP(3),
    "expectedFrom" TIMESTAMP(3) NOT NULL,
    "expectedTo" TIMESTAMP(3) NOT NULL,
    "actualFrom" TIMESTAMP(3),
    "actualTo" TIMESTAMP(3),
    "rowCount" INTEGER NOT NULL,
    "createdCount" INTEGER NOT NULL,
    "updatedCount" INTEGER NOT NULL,
    "unchangedCount" INTEGER NOT NULL,
    "rejectedRows" INTEGER NOT NULL,
    "testRows" INTEGER NOT NULL,
    "heldRows" INTEGER NOT NULL,
    "warnings" JSONB NOT NULL,
    "mappingVersion" TEXT NOT NULL,
    "forcedById" TEXT,
    "forcedNote" TEXT,
    "uploadedById" TEXT,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "raw" BYTEA,

    CONSTRAINT "ReportUpload_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportRowIssue" (
    "id" TEXT NOT NULL,
    "uploadId" TEXT NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "invoiceNo" TEXT,
    "code" TEXT NOT NULL,
    "message" TEXT NOT NULL,

    CONSTRAINT "ReportRowIssue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HeldOrderRow" (
    "id" TEXT NOT NULL,
    "uploadId" TEXT NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "invoiceNo" TEXT,
    "createdByUsername" TEXT,
    "phoneRaw" TEXT,
    "reason" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "HeldOrderRow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EtapsUser" (
    "username" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "userId" TEXT,
    "etapsRole" "EtapsRole",
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "firstSeenInUploadId" TEXT,
    "mappedById" TEXT,
    "mappedAt" TIMESTAMP(3),

    CONSTRAINT "EtapsUser_pkey" PRIMARY KEY ("username")
);

-- CreateTable
CREATE TABLE "OrderStatusMap" (
    "rawValue" TEXT NOT NULL,
    "state" "OrderState" NOT NULL,
    "note" TEXT,

    CONSTRAINT "OrderStatusMap_pkey" PRIMARY KEY ("rawValue")
);

-- CreateTable
CREATE TABLE "TestPhone" (
    "phoneE164" TEXT NOT NULL,
    "note" TEXT,
    "addedById" TEXT,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TestPhone_pkey" PRIMARY KEY ("phoneE164")
);

-- CreateIndex
CREATE INDEX "ReportUpload_kind_uploadedAt_idx" ON "ReportUpload"("kind", "uploadedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ReportUpload_kind_sha256_key" ON "ReportUpload"("kind", "sha256");

-- CreateIndex
CREATE INDEX "ReportRowIssue_uploadId_idx" ON "ReportRowIssue"("uploadId");

-- CreateIndex
CREATE INDEX "HeldOrderRow_uploadId_idx" ON "HeldOrderRow"("uploadId");

-- CreateIndex
CREATE INDEX "HeldOrderRow_invoiceNo_idx" ON "HeldOrderRow"("invoiceNo");

-- CreateIndex
CREATE INDEX "HeldOrderRow_resolvedAt_idx" ON "HeldOrderRow"("resolvedAt");

-- AddForeignKey
ALTER TABLE "ReportRowIssue" ADD CONSTRAINT "ReportRowIssue_uploadId_fkey" FOREIGN KEY ("uploadId") REFERENCES "ReportUpload"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HeldOrderRow" ADD CONSTRAINT "HeldOrderRow_uploadId_fkey" FOREIGN KEY ("uploadId") REFERENCES "ReportUpload"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Seed rows (new tables only; ON CONFLICT DO NOTHING keeps anything a manager has already set).
INSERT INTO "TestPhone" ("phoneE164", "note") VALUES ('+923222222222', 'Reference test number')
ON CONFLICT DO NOTHING;

INSERT INTO "OrderStatusMap" ("rawValue", "state", "note") VALUES
  ('received', 'OPEN', 'etaps status word'),
  ('on hold', 'OPEN', 'etaps status word'),
  ('shipped', 'SHIPPED', 'etaps status word'),
  ('delivered', 'DELIVERED', 'etaps status word'),
  ('returned', 'RETURNED', 'etaps status word'),
  ('cancelled', 'CANCELLED', 'etaps status word')
ON CONFLICT DO NOTHING;

INSERT INTO "EtapsUser" ("username", "displayName", "etapsRole") VALUES ('shopify', 'Shopify', 'WEBSITE')
ON CONFLICT DO NOTHING;
