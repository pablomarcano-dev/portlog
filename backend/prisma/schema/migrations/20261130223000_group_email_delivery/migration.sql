ALTER TABLE "email_dispatches"
  ADD COLUMN "groupIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "groupReportKey" TEXT,
  ADD COLUMN "groupDeliveryState" TEXT;
CREATE INDEX "email_dispatches_pedrId_groupReportKey_idx" ON "email_dispatches"("pedrId", "groupReportKey");
CREATE INDEX "email_dispatches_groupIds_idx" ON "email_dispatches" USING GIN ("groupIds");
