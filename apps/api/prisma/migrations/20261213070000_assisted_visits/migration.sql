BEGIN;

ALTER TABLE "RequesterProfile"
  ADD COLUMN "linkCodeHash" TEXT,
  ADD COLUMN "linkCodeExpiresAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "RequesterProfile_linkCodeHash_key" ON "RequesterProfile" ("linkCodeHash");

ALTER TABLE "Recipient" ADD COLUMN "linkedByUserId" TEXT REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Old calls don't identify the staff member. Leave their recorder unknown;
-- the legacy fallback administrator is not evidence of a household link.
ALTER TABLE "HelpRequest"
  ALTER COLUMN "requesterUserId" DROP NOT NULL,
  ADD COLUMN "recordedByUserId" TEXT REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN "confirmedByUserId" TEXT REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN "intakeKey" TEXT;
CREATE UNIQUE INDEX "HelpRequest_recordedByUserId_intakeKey_key" ON "HelpRequest" ("recordedByUserId", "intakeKey");

-- The admin migration moved assignments and requests to profile IDs, but
-- left activity logs referencing login IDs. Abort on any unmatched record.
ALTER TABLE "ActivityLog" DROP CONSTRAINT "ActivityLog_helperId_fkey";
UPDATE "ActivityLog" l SET "helperId" = h."id"
FROM "HelperProfile" h WHERE l."helperId" = h."userId" AND h."id" <> h."userId";
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_helperId_fkey"
  FOREIGN KEY ("helperId") REFERENCES "HelperProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
