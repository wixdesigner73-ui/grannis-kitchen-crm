-- AlterTable
ALTER TABLE "DailyAssignment" ADD COLUMN     "assignedById" TEXT,
ADD COLUMN     "endedAt" TIMESTAMP(3),
ADD COLUMN     "movedFromAgentId" TEXT,
ADD COLUMN     "overrideReason" TEXT,
ADD COLUMN     "source" TEXT;

-- CreateIndex
CREATE INDEX "DailyAssignment_status_assignDate_idx" ON "DailyAssignment"("status", "assignDate");

-- CreateIndex
CREATE INDEX "DailyAssignment_assignedById_idx" ON "DailyAssignment"("assignedById");

-- AddForeignKey
ALTER TABLE "DailyAssignment" ADD CONSTRAINT "DailyAssignment_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyAssignment" ADD CONSTRAINT "DailyAssignment_movedFromAgentId_fkey" FOREIGN KEY ("movedFromAgentId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

