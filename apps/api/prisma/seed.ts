import { config as loadEnvironmentFile } from "dotenv";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

loadEnvironmentFile({
  path: new URL("../../../.env", import.meta.url),
  quiet: true,
});

function getEnvironment(name: "DATABASE_URL" | "SEED_DEMO_PASSWORD", fallback?: string) {
  const value = process.env[name] || fallback;
  if (!value) {
    throw new Error(`${name} is required to seed the database.`);
  }
  return value;
}

const connectionString = getEnvironment("DATABASE_URL", "postgresql://darori:darori_dev@localhost:5433/darori?schema=public");
const password = getEnvironment("SEED_DEMO_PASSWORD", "admin1234!");


const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

const ids = {
  admin: "00000000-0000-4000-8000-000000000001",
  helper: "00000000-0000-4000-8000-000000000002",
  requester: "00000000-0000-4000-8000-000000000003",
  child: "00000000-0000-4000-8000-000000000101",
  elderly: "00000000-0000-4000-8000-000000000102",
  serviceRegion: "00000000-0000-4000-8000-000000000201",
  assignment: "00000000-0000-4000-8000-000000000301",
  request: "00000000-0000-4000-8000-000000000401",
} as const;

async function main() {
  const passwordHash = await bcrypt.hash(password, 12);

  await prisma.user.upsert({
    where: { email: "admin@example.com" },
    update: { name: "다로리 관리자", passwordHash, role: "ADMIN", status: "ACTIVE" },
    create: {
      id: ids.admin,
      email: "admin@example.com",
      name: "다로리 관리자",
      passwordHash,
      role: "ADMIN",
    },
  });

  await prisma.user.upsert({
    where: { email: "helper@example.com" },
    update: { name: "김도움", passwordHash, role: "HELPER", status: "ACTIVE" },
    create: {
      id: ids.helper,
      email: "helper@example.com",
      name: "김도움",
      passwordHash,
      role: "HELPER",
    },
  });

  await prisma.user.upsert({
    where: { email: "requester@example.com" },
    update: { name: "보호자", passwordHash, role: "REQUESTER", status: "ACTIVE" },
    create: {
      id: ids.requester,
      email: "requester@example.com",
      name: "보호자",
      passwordHash,
      role: "REQUESTER",
    },
  });

  await prisma.helperProfile.upsert({
    where: { userId: ids.helper },
    update: {
      name: "김도움",
      phone: "010-1234-5678",
      email: "helper@example.com",
      helperStatus: "ACTIVE",
      residenceRegion: "청도읍",
      approvedAt: new Date(),
    },
    create: {
      id: ids.helper,
      userId: ids.helper,
      name: "김도움",
      phone: "010-1234-5678",
      email: "helper@example.com",
      helperStatus: "ACTIVE",
      residenceRegion: "청도읍",
      approvedAt: new Date(),
    },
  });

  await prisma.requesterProfile.upsert({
    where: { userId: ids.requester },
    update: {},
    create: { userId: ids.requester },
  });

  await prisma.helperServiceRegion.upsert({
    where: { id: ids.serviceRegion },
    update: { helperId: ids.helper, region: "청도읍" },
    create: { id: ids.serviceRegion, helperId: ids.helper, region: "청도읍" },
  });

  await prisma.recipient.upsert({
    where: { id: ids.child },
    update: {
      requesterUserId: ids.requester,
      name: "김아이",
      type: "CHILD",
      age: 9,
      phone: "010-2222-0004",
      region: "청도읍",
      address: "청도읍 ○○로 21",
    },
    create: {
      id: ids.child,
      requesterUserId: ids.requester,
      name: "김아이",
      type: "CHILD",
      age: 9,
      phone: "010-2222-0004",
      region: "청도읍",
      address: "청도읍 ○○로 21",
      careNeeds: "등하원 동행",
    },
  });

  await prisma.recipient.upsert({
    where: { id: ids.elderly },
    update: {
      requesterUserId: ids.requester,
      name: "김어르신",
      type: "ELDERLY",
      age: null,
      phone: "010-2222-0001",
      region: "화양읍",
      address: "화양읍 고수리 100",
    },
    create: {
      id: ids.elderly,
      requesterUserId: ids.requester,
      name: "김어르신",
      type: "ELDERLY",
      age: null,
      phone: "010-2222-0001",
      region: "화양읍",
      address: "화양읍 고수리 100",
      careNeeds: "병원 동행",
    },
  });

  await prisma.careAssignment.upsert({
    where: { id: ids.assignment },
    update: { recipientId: ids.child, helperId: ids.helper, status: "ACTIVE", activeTo: null },
    create: {
      id: ids.assignment,
      recipientId: ids.child,
      helperId: ids.helper,
      status: "ACTIVE",
    },
  });

  const requestedFor = new Date();
  requestedFor.setUTCDate(requestedFor.getUTCDate() + 7);
  requestedFor.setUTCHours(1, 0, 0, 0);

  await prisma.helpRequest.upsert({
    where: { id: ids.request },
    update: {
      requesterUserId: ids.requester,
      recipientId: ids.child,
      helperId: ids.helper,
      careType: "PICKUP",
      status: "REQUESTED",
    },
    create: {
      id: ids.request,
      requesterUserId: ids.requester,
      recipientId: ids.child,
      helperId: ids.helper,
      careType: "PICKUP",
      status: "REQUESTED",
      requestedFor,
      notes: "개발용 등하원 동행 요청",
    },
  });

  await prisma.systemSettings.upsert({
    where: { id: "singleton" },
    update: {
      activityUnitPrice: 10000,
      totalBudget: 20000000,
      monthlyBudget: 3000000,
    },
    create: {
      id: "singleton",
      activityUnitPrice: 10000,
      totalBudget: 20000000,
      monthlyBudget: 3000000,
    },
  });

}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error: unknown) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
