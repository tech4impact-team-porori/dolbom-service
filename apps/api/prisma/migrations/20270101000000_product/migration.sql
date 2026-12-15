-- CreateEnum
CREATE TYPE "RequesterKind" AS ENUM ('SELF', 'GUARDIAN');

-- CreateEnum
CREATE TYPE "HouseholdLinkStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'REVOKED');

-- CreateEnum
CREATE TYPE "ScheduleChangeKind" AS ENUM ('OCCURRENCE', 'SERIES');

-- CreateEnum
CREATE TYPE "ScheduleChangeStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "ActivityVerification" ADD COLUMN     "endAccuracy" DOUBLE PRECISION,
ADD COLUMN     "startAccuracy" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "HelpRequest" ADD COLUMN     "location" TEXT,
ADD COLUMN     "scheduleId" TEXT;

-- AlterTable
ALTER TABLE "HelperProfile" ADD COLUMN     "availability" TEXT,
ADD COLUMN     "careTypes" "CareType"[] DEFAULT ARRAY[]::"CareType"[],
ADD COLUMN     "contactHours" TEXT,
ADD COLUMN     "travelRange" TEXT;

-- AlterTable
ALTER TABLE "RequesterProfile" ADD COLUMN     "contactHours" TEXT,
ADD COLUMN     "kind" "RequesterKind",
ADD COLUMN     "residenceRegion" TEXT;

-- AlterTable
ALTER TABLE "Withdrawal" ADD COLUMN     "idempotencyKey" TEXT;

-- CreateTable
CREATE TABLE "HouseholdInvite" (
    "id" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "primaryUserId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HouseholdInvite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HouseholdLink" (
    "id" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "primaryUserId" TEXT NOT NULL,
    "memberUserId" TEXT NOT NULL,
    "status" "HouseholdLinkStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HouseholdLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CareSchedule" (
    "id" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "careType" "CareType" NOT NULL,
    "weekdays" INTEGER[],
    "time" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "location" TEXT,
    "notes" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CareSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScheduleChange" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "requestId" TEXT,
    "kind" "ScheduleChangeKind" NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "date" DATE,
    "time" TEXT,
    "location" TEXT,
    "notes" TEXT,
    "weekdays" INTEGER[],
    "careType" "CareType",
    "status" "ScheduleChangeStatus" NOT NULL DEFAULT 'PENDING',
    "decidedByUserId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScheduleChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HouseholdInvite_codeHash_key" ON "HouseholdInvite"("codeHash");

-- CreateIndex
CREATE INDEX "HouseholdInvite_recipientId_idx" ON "HouseholdInvite"("recipientId");

-- CreateIndex
CREATE INDEX "HouseholdLink_memberUserId_status_idx" ON "HouseholdLink"("memberUserId", "status");

-- CreateIndex
CREATE INDEX "HouseholdLink_primaryUserId_status_idx" ON "HouseholdLink"("primaryUserId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "HouseholdLink_recipientId_memberUserId_key" ON "HouseholdLink"("recipientId", "memberUserId");

-- CreateIndex
CREATE INDEX "CareSchedule_recipientId_idx" ON "CareSchedule"("recipientId");

-- CreateIndex
CREATE INDEX "ScheduleChange_scheduleId_status_idx" ON "ScheduleChange"("scheduleId", "status");

-- CreateIndex
CREATE INDEX "ScheduleChange_status_idx" ON "ScheduleChange"("status");

-- CreateIndex
CREATE INDEX "HelpRequest_scheduleId_idx" ON "HelpRequest"("scheduleId");

-- CreateIndex
CREATE UNIQUE INDEX "Withdrawal_helperId_idempotencyKey_key" ON "Withdrawal"("helperId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "HelpRequest" ADD CONSTRAINT "HelpRequest_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "CareSchedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HouseholdInvite" ADD CONSTRAINT "HouseholdInvite_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "Recipient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HouseholdInvite" ADD CONSTRAINT "HouseholdInvite_primaryUserId_fkey" FOREIGN KEY ("primaryUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HouseholdLink" ADD CONSTRAINT "HouseholdLink_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "Recipient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HouseholdLink" ADD CONSTRAINT "HouseholdLink_primaryUserId_fkey" FOREIGN KEY ("primaryUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HouseholdLink" ADD CONSTRAINT "HouseholdLink_memberUserId_fkey" FOREIGN KEY ("memberUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CareSchedule" ADD CONSTRAINT "CareSchedule_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "Recipient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleChange" ADD CONSTRAINT "ScheduleChange_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "CareSchedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleChange" ADD CONSTRAINT "ScheduleChange_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "HelpRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleChange" ADD CONSTRAINT "ScheduleChange_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleChange" ADD CONSTRAINT "ScheduleChange_decidedByUserId_fkey" FOREIGN KEY ("decidedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
