-- M5: etaps ledger columns on "Order". Additive only: every new column is nullable or has a
-- default, so existing rows stay valid and nothing is rewritten by an UPDATE. Nothing reads
-- these columns until the ledger switch is turned on.

-- AlterEnum
ALTER TYPE "DataSource" ADD VALUE 'ETAPS';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "channel" "OrderChannel" NOT NULL DEFAULT 'UNKNOWN',
ADD COLUMN     "courier" TEXT,
ADD COLUMN     "createdByUsername" TEXT,
ADD COLUMN     "deliveredAt" TIMESTAMP(3),
ADD COLUMN     "deliveryCharges" DECIMAL(12,2),
ADD COLUMN     "firstSeenAt" TIMESTAMP(3),
ADD COLUMN     "heldReason" TEXT,
ADD COLUMN     "invoiceNo" TEXT,
ADD COLUMN     "isReplacement" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isSynthetic" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isTest" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "itemsComplete" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lastSeenAt" TIMESTAMP(3),
ADD COLUMN     "lastUploadId" TEXT,
ADD COLUMN     "orderSourceRaw" TEXT,
ADD COLUMN     "paymentMethod" TEXT,
ADD COLUMN     "productsText" TEXT,
ADD COLUMN     "shippedAt" TIMESTAMP(3),
ADD COLUMN     "state" "OrderState" NOT NULL DEFAULT 'UNMAPPED',
ADD COLUMN     "statusRaw" TEXT,
ADD COLUMN     "statusUpdatedAt" TIMESTAMP(3),
ADD COLUMN     "supersededById" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Order_invoiceNo_key" ON "Order"("invoiceNo");

-- CreateIndex
CREATE INDEX "Order_channel_orderDate_idx" ON "Order"("channel", "orderDate");

-- CreateIndex
CREATE INDEX "Order_customerId_orderDate_idx" ON "Order"("customerId", "orderDate");

-- CreateIndex
CREATE INDEX "Order_state_idx" ON "Order"("state");

-- CreateIndex
CREATE INDEX "Order_createdByUsername_idx" ON "Order"("createdByUsername");

-- CreateIndex
CREATE INDEX "Order_lastUploadId_idx" ON "Order"("lastUploadId");

-- CreateIndex
CREATE INDEX "Order_supersededById_idx" ON "Order"("supersededById");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_lastUploadId_fkey" FOREIGN KEY ("lastUploadId") REFERENCES "ReportUpload"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_supersededById_fkey" FOREIGN KEY ("supersededById") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
