-- CreateEnum
CREATE TYPE "ScheduleScope" AS ENUM ('AGENTS', 'WHATSAPP', 'USER');

-- CreateEnum
CREATE TYPE "ClosureKind" AS ENUM ('HOLIDAY', 'LEAVE', 'DAY_OFF', 'SHORT_SHIFT');

-- CreateEnum
CREATE TYPE "WhatsappBatchStatus" AS ENUM ('GENERATED', 'SENT', 'CANCELLED');

-- CreateTable
CREATE TABLE "DutySchedule" (
    "id" TEXT NOT NULL,
    "scheduleKey" TEXT NOT NULL,
    "scope" "ScheduleScope" NOT NULL,
    "userId" TEXT,
    "weekday" INTEGER NOT NULL,
    "isWorking" BOOLEAN NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "DutySchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarClosure" (
    "id" TEXT NOT NULL,
    "scope" "ScheduleScope" NOT NULL,
    "userId" TEXT,
    "date" DATE NOT NULL,
    "kind" "ClosureKind" NOT NULL,
    "startMinute" INTEGER,
    "endMinute" INTEGER,
    "label" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CalendarClosure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsappBatch" (
    "id" TEXT NOT NULL,
    "forDate" DATE NOT NULL,
    "status" "WhatsappBatchStatus" NOT NULL DEFAULT 'GENERATED',
    "activeKey" TEXT,
    "layout" JSONB NOT NULL,
    "fileFormat" TEXT NOT NULL,
    "messageCount" INTEGER NOT NULL,
    "controlCount" INTEGER NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "generatedById" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3),
    "sentById" TEXT,
    "sentCount" INTEGER,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "cancelNote" TEXT,

    CONSTRAINT "WhatsappBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsappBatchItem" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "phoneE164" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "isControl" BOOLEAN NOT NULL DEFAULT false,
    "fields" JSONB NOT NULL,
    "removedAt" TIMESTAMP(3),
    "removedById" TEXT,
    "removeReason" TEXT,

    CONSTRAINT "WhatsappBatchItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsappExclusionUpload" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rowCount" INTEGER NOT NULL,
    "matchedCount" INTEGER NOT NULL,
    "unmatchedCount" INTEGER NOT NULL,
    "invalidCount" INTEGER NOT NULL,
    "alreadyCount" INTEGER NOT NULL,
    "addedCount" INTEGER NOT NULL,
    "summary" JSONB NOT NULL,
    "undoneAt" TIMESTAMP(3),
    "undoneById" TEXT,

    CONSTRAINT "WhatsappExclusionUpload_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsappExclusion" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "uploadId" TEXT NOT NULL,
    "phoneE164" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "addedById" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "removedById" TEXT,
    "removeNote" TEXT,
    "activeKey" TEXT,

    CONSTRAINT "WhatsappExclusion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DutySchedule_scheduleKey_key" ON "DutySchedule"("scheduleKey");

-- CreateIndex
CREATE INDEX "CalendarClosure_scope_date_idx" ON "CalendarClosure"("scope", "date");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsappBatch_activeKey_key" ON "WhatsappBatch"("activeKey");

-- CreateIndex
CREATE INDEX "WhatsappBatch_forDate_idx" ON "WhatsappBatch"("forDate");

-- CreateIndex
CREATE INDEX "WhatsappBatchItem_customerId_idx" ON "WhatsappBatchItem"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsappBatchItem_batchId_customerId_key" ON "WhatsappBatchItem"("batchId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsappExclusionUpload_sha256_key" ON "WhatsappExclusionUpload"("sha256");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsappExclusion_activeKey_key" ON "WhatsappExclusion"("activeKey");

-- CreateIndex
CREATE INDEX "WhatsappExclusion_customerId_removedAt_idx" ON "WhatsappExclusion"("customerId", "removedAt");

-- CreateIndex
CREATE INDEX "WhatsappExclusion_uploadId_idx" ON "WhatsappExclusion"("uploadId");

-- AddForeignKey
ALTER TABLE "WhatsappBatchItem" ADD CONSTRAINT "WhatsappBatchItem_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "WhatsappBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsappBatchItem" ADD CONSTRAINT "WhatsappBatchItem_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsappExclusion" ADD CONSTRAINT "WhatsappExclusion_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsappExclusion" ADD CONSTRAINT "WhatsappExclusion_uploadId_fkey" FOREIGN KEY ("uploadId") REFERENCES "WhatsappExclusionUpload"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
