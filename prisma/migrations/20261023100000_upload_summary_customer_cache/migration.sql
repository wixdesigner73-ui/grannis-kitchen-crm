-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "hasOpenOrder" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lastOrderAnyDate" TIMESTAMP(3),
ADD COLUMN     "lastOrderState" "OrderState";

-- AlterTable
ALTER TABLE "ReportUpload" ADD COLUMN     "chosenDay" TEXT,
ADD COLUMN     "createdByConfirmedAt" TIMESTAMP(3),
ADD COLUMN     "createdByConfirmedById" TEXT,
ADD COLUMN     "summary" JSONB;
