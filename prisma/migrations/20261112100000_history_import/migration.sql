-- CreateEnum
CREATE TYPE "CallDirection" AS ENUM ('OUTBOUND', 'INBOUND');

-- CreateEnum
CREATE TYPE "HistoryFileKind" AS ENUM ('ORDERS', 'CALLS');

-- CreateEnum
CREATE TYPE "HistoryChunkStatus" AS ENUM ('PREVIEWED', 'APPLIED', 'FAILED');

-- CreateEnum
CREATE TYPE "CallAgentKind" AS ENUM ('PENDING', 'USER', 'FORMER', 'SYSTEM');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "creditedAgentKey" TEXT,
ADD COLUMN     "historyChunkId" TEXT;

-- CreateTable
CREATE TABLE "HistoryImportChunk" (
    "id" TEXT NOT NULL,
    "kind" "HistoryFileKind" NOT NULL,
    "filename" TEXT NOT NULL,
    "fileSha256" TEXT NOT NULL,
    "chunkKey" TEXT NOT NULL,
    "status" "HistoryChunkStatus" NOT NULL,
    "rowsRead" INTEGER NOT NULL,
    "summary" JSONB NOT NULL,
    "planHash" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedAt" TIMESTAMP(3),

    CONSTRAINT "HistoryImportChunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallAgentAlias" (
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "spellings" JSONB NOT NULL,
    "callCount" INTEGER NOT NULL DEFAULT 0,
    "firstCallAt" TIMESTAMP(3),
    "lastCallAt" TIMESTAMP(3),
    "kind" "CallAgentKind" NOT NULL DEFAULT 'PENDING',
    "userId" TEXT,
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),

    CONSTRAINT "CallAgentAlias_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "ImportedCall" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "phoneE164" TEXT NOT NULL,
    "calledAt" TIMESTAMP(3) NOT NULL,
    "direction" "CallDirection" NOT NULL,
    "result" "CallResult" NOT NULL,
    "dropped" BOOLEAN NOT NULL DEFAULT false,
    "durationSecs" INTEGER,
    "answeredSecs" INTEGER,
    "agentKey" TEXT,
    "dedupeKey" TEXT NOT NULL,
    "sourceFile" TEXT NOT NULL,
    "externalId" TEXT,
    "orderInvoice" TEXT,
    "chunkId" TEXT,

    CONSTRAINT "ImportedCall_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HistoryImportChunk_fileSha256_chunkKey_key" ON "HistoryImportChunk"("fileSha256", "chunkKey");

-- CreateIndex
CREATE UNIQUE INDEX "ImportedCall_dedupeKey_key" ON "ImportedCall"("dedupeKey");

-- CreateIndex
CREATE INDEX "ImportedCall_customerId_calledAt_idx" ON "ImportedCall"("customerId", "calledAt");

-- CreateIndex
CREATE INDEX "ImportedCall_agentKey_calledAt_idx" ON "ImportedCall"("agentKey", "calledAt");

-- CreateIndex
CREATE INDEX "Order_historyChunkId_idx" ON "Order"("historyChunkId");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_historyChunkId_fkey" FOREIGN KEY ("historyChunkId") REFERENCES "HistoryImportChunk"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallAgentAlias" ADD CONSTRAINT "CallAgentAlias_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportedCall" ADD CONSTRAINT "ImportedCall_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportedCall" ADD CONSTRAINT "ImportedCall_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "HistoryImportChunk"("id") ON DELETE SET NULL ON UPDATE CASCADE;

