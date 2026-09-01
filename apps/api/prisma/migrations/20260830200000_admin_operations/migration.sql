-- CreateEnum
DO $$ BEGIN
    CREATE TYPE "ActivityType" AS ENUM ('GENERAL', 'PICKUP', 'COMMUNITY', 'EMERGENCY', 'OTHER');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- CreateEnum
DO $$ BEGIN
    CREATE TYPE "WithdrawalStatus" AS ENUM ('REQUESTED', 'PAID', 'REJECTED');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- AlterTable Recipient
ALTER TABLE "Recipient" ADD COLUMN IF NOT EXISTS "age" INTEGER,
ADD COLUMN IF NOT EXISTS "phone" TEXT,
ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Recipient_archivedAt_idx" ON "Recipient"("archivedAt");

-- AlterTable HelperProfile
ALTER TABLE "HelperProfile" ADD COLUMN IF NOT EXISTS "id" TEXT,
ADD COLUMN IF NOT EXISTS "name" TEXT,
ADD COLUMN IF NOT EXISTS "phone" TEXT,
ADD COLUMN IF NOT EXISTS "email" TEXT;

-- Update HelperProfile id to match userId for existing rows
UPDATE "HelperProfile" SET "id" = "userId" WHERE "id" IS NULL;
ALTER TABLE "HelperProfile" ALTER COLUMN "id" SET NOT NULL;
ALTER TABLE "HelperProfile" DROP CONSTRAINT IF EXISTS "HelperProfile_pkey" CASCADE;
DO $$ BEGIN
    ALTER TABLE "HelperProfile" ADD CONSTRAINT "HelperProfile_pkey" PRIMARY KEY ("id");
EXCEPTION
    WHEN duplicate_table OR duplicate_object THEN null;
END $$;
ALTER TABLE "HelperProfile" ALTER COLUMN "userId" DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "HelperProfile_userId_key" ON "HelperProfile"("userId");

-- Re-establish foreign keys to HelperProfile(id) if dropped by CASCADE
DO $$ BEGIN
    ALTER TABLE "HelperServiceRegion" ADD CONSTRAINT "HelperServiceRegion_helperId_fkey" FOREIGN KEY ("helperId") REFERENCES "HelperProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    ALTER TABLE "CareAssignment" ADD CONSTRAINT "CareAssignment_helperId_fkey" FOREIGN KEY ("helperId") REFERENCES "HelperProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    ALTER TABLE "MonthlySettlement" ADD CONSTRAINT "MonthlySettlement_helperId_fkey" FOREIGN KEY ("helperId") REFERENCES "HelperProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

ALTER TABLE "HelpRequest" DROP CONSTRAINT IF EXISTS "HelpRequest_helperId_fkey";
DO $$ BEGIN
    ALTER TABLE "HelpRequest" ADD CONSTRAINT "HelpRequest_helperId_fkey" FOREIGN KEY ("helperId") REFERENCES "HelperProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;



-- AlterTable ActivityLog
ALTER TABLE "ActivityLog" ADD COLUMN IF NOT EXISTS "activityType" "ActivityType" NOT NULL DEFAULT 'GENERAL',
ADD COLUMN IF NOT EXISTS "gpsStartLat" DECIMAL(9,6),
ADD COLUMN IF NOT EXISTS "gpsStartLng" DECIMAL(9,6),
ADD COLUMN IF NOT EXISTS "gpsStartAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "gpsEndLat" DECIMAL(9,6),
ADD COLUMN IF NOT EXISTS "gpsEndLng" DECIMAL(9,6),
ADD COLUMN IF NOT EXISTS "gpsEndAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "isManual" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS "reviewedByUserId" TEXT;

-- AlterTable MonthlySettlement
ALTER TABLE "MonthlySettlement" ADD COLUMN IF NOT EXISTS "unitPrice" INTEGER NOT NULL DEFAULT 10000,
ADD COLUMN IF NOT EXISTS "reviewedByUserId" TEXT;

-- CreateTable Withdrawal
CREATE TABLE IF NOT EXISTS "Withdrawal" (
    "id" TEXT NOT NULL,
    "helperId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" "WithdrawalStatus" NOT NULL DEFAULT 'REQUESTED',
    "rejectionReason" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" TIMESTAMP(3),
    "rejectedAt" TIMESTAMP(3),
    "reviewedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Withdrawal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Withdrawal_helperId_status_idx" ON "Withdrawal"("helperId", "status");
CREATE INDEX IF NOT EXISTS "Withdrawal_requestedAt_idx" ON "Withdrawal"("requestedAt");

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "Withdrawal" ADD CONSTRAINT "Withdrawal_helperId_fkey" FOREIGN KEY ("helperId") REFERENCES "HelperProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

