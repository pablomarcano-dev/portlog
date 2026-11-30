-- Personal usernames identify agents; a branch mailbox may be shared.
DROP INDEX IF EXISTS "users_email_key";
CREATE INDEX "users_email_idx" ON "users"("email");
ALTER TABLE "sof_timesheets" ADD COLUMN "cargoEstimates" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN "estimatesVersion" INTEGER NOT NULL DEFAULT 0;
