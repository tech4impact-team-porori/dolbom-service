-- CreateEnum
CREATE TYPE "ActivityType" AS ENUM ('GENERAL', 'PICKUP', 'COMMUNITY', 'EMERGENCY', 'OTHER');

-- CreateEnum
CREATE TYPE "WithdrawalStatus" AS ENUM ('REQUESTED', 'PAID', 'REJECTED');

-- AlterTable
ALTER TABLE "Recipient" ADD COLUMN "age" INTEGER,
ADD COLUMN "phone" TEXT,
ADD COLUMN "archivedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Recipient_archivedAt_idx" ON "Recipient"("archivedAt");

-- AlterTable
ALTER TABLE "HelperProfile" ADD COLUMN "id" TEXT,
ADD COLUMN "name" TEXT,
ADD COLUMN "phone" TEXT,
ADD COLUMN "email" TEXT;

-- Update HelperProfile id to match userId for existing rows
UPDATE "HelperProfile" SET "id" = "userId" WHERE "id" IS NULL;
ALTER TABLE "HelperProfile" ALTER COLUMN "id" SET NOT NULL;
ALTER TABLE "HelperProfile" DROP CONSTRAINT "HelperProfile_pkey";
ALTER TABLE "HelperProfile" ADD CONSTRAINT "HelperProfile_pkey" PRIMARY KEY ("id");
ALTER TABLE "HelperProfile" ALTER COLUMN "userId" DROP NOT NULL;
CREATE UNIQUE INDEX "HelperProfile_userId_key" ON "HelperProfile"("userId");

-- AlterTable
ALTER TABLE "ActivityLog" ADD COLUMN "activityType" "ActivityType" NOT NULL DEFAULT 'GENERAL',
ADD COLUMN "gpsStartLat" DECIMAL(9,6),
ADD COLUMN "gpsStartLng" DECIMAL(9,6),
ADD COLUMN "gpsStartAt" TIMESTAMP(3),
ADD COLUMN "gpsEndLat" DECIMAL(9,6),
ADD COLUMN "gpsEndLng" DECIMAL(9,6),
ADD COLUMN "gpsEndAt" TIMESTAMP(3),
ADD COLUMN "isManual" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "reviewedByUserId" TEXT;

-- AlterTable
ALTER TABLE "MonthlySettlement" ADD COLUMN "unitPrice" INTEGER NOT NULL DEFAULT 10000,
ADD COLUMN "reviewedByUserId" TEXT;

-- CreateTable
CREATE TABLE "Withdrawal" (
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
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Withdrawal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Withdrawal_helperId_status_idx" ON "Withdrawal"("helperId", "status");
CREATE INDEX "Withdrawal_requestedAt_idx" ON "Withdrawal"("requestedAt");

-- AddForeignKey
ALTER TABLE "Withdrawal" ADD CONSTRAINT "Withdrawal_helperId_fkey" FOREIGN KEY ("helperId") REFERENCES "HelperProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
