-- CreateEnum
CREATE TYPE "RetryMode" AS ENUM ('NEXT_WORKING_DAY_OTHER_WINDOW', 'SAME_DAY_LATER_OR_NEXT_DAY', 'FIXED_WORKING_DAYS', 'NONE');

-- CreateEnum
CREATE TYPE "StopReason" AS ENUM ('DONT_CALL_AGAIN', 'COMPLAINT', 'WRONG_NUMBER', 'WHATSAPP_STOP');

-- CreateEnum
CREATE TYPE "CallResult" AS ENUM ('CONNECTED', 'BUSY', 'NO_ANSWER');

-- AlterTable
ALTER TABLE "CallLog" ADD COLUMN     "reasonCode" TEXT,
ADD COLUMN     "result" "CallResult",
ADD COLUMN     "timeWindowKey" TEXT;

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "avoidWindowKey" TEXT,
ADD COLUMN     "callPausedUntil" DATE,
ADD COLUMN     "noAnswerStreak" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "pauseReasonKey" TEXT,
ADD COLUMN     "preferredCallTime" TEXT,
ADD COLUMN     "whatsappPausedUntil" DATE;

-- AlterTable
ALTER TABLE "StatusRule" ADD COLUMN     "attemptsBeforeLongPause" INTEGER,
ADD COLUMN     "callbackRequired" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "createsPendingSale" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "earnsCommission" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isFixedStop" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "longPauseWorkingDays" INTEGER,
ADD COLUMN     "noteRequired" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "pauseWorkingDays" INTEGER,
ADD COLUMN     "pausesWhatsapp" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "reasonRequired" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "retryAfterMinutes" INTEGER,
ADD COLUMN     "retryMode" "RetryMode",
ADD COLUMN     "stopReason" "StopReason";

-- CreateTable
CREATE TABLE "StopListEntry" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "reason" "StopReason" NOT NULL,
    "note" TEXT,
    "source" TEXT NOT NULL,
    "addedById" TEXT,
    "callLogId" TEXT,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clearedAt" TIMESTAMP(3),
    "clearedById" TEXT,
    "clearNote" TEXT,
    "activeKey" TEXT,

    CONSTRAINT "StopListEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StopListEntry_activeKey_key" ON "StopListEntry"("activeKey");

-- CreateIndex
CREATE INDEX "StopListEntry_customerId_clearedAt_idx" ON "StopListEntry"("customerId", "clearedAt");

-- CreateIndex
CREATE INDEX "StopListEntry_reason_clearedAt_idx" ON "StopListEntry"("reason", "clearedAt");

-- AddForeignKey
ALTER TABLE "StopListEntry" ADD CONSTRAINT "StopListEntry_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
