-- T-TEAM: who recorded a sale on an agent's behalf, and why an assignment ended. Additive only: nullable columns, no data touched.
ALTER TABLE "CallLog" ADD COLUMN "recordedById" TEXT;
ALTER TABLE "CallLog" ADD CONSTRAINT "CallLog_recordedById_fkey"
  FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "CallLog_recordedById_idx" ON "CallLog"("recordedById");

ALTER TABLE "DailyAssignment" ADD COLUMN "endReason" TEXT;
