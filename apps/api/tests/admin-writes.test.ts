import bcrypt from "bcryptjs";
import { beforeEach, describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import { MemoryAdminRepository } from "../src/modules/admin/admin-repository.js";
import type {
  AuthRepository,
  AuthSessionRecord,
  AuthUserRecord,
  CreateSessionInput,
} from "../src/modules/auth/auth-repository.js";

class MemoryAuthRepository implements AuthRepository {
  users = new Map<string, AuthUserRecord>();
  sessions = new Map<string, AuthSessionRecord>();

  async findUserByEmail(email: string) {
    return [...this.users.values()].find((u) => u.email === email) ?? null;
  }

  async createSession(input: CreateSessionInput) {
    const user = this.users.get(input.userId);
    if (!user) throw new Error("User not found");
    const record: AuthSessionRecord = {
      id: `session-${this.sessions.size + 1}`,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
      revokedAt: null,
      user,
    };
    this.sessions.set(record.id, record);
    return { id: record.id };
  }

  async findSessionByTokenHash(tokenHash: string) {
    return [...this.sessions.values()].find((s) => s.tokenHash === tokenHash) ?? null;
  }

  async revokeSession(sessionId: string, revokedAt: Date) {
    const session = this.sessions.get(sessionId);
    if (session) session.revokedAt = revokedAt;
  }

  async touchSession() {}
}

describe("Admin Write API & Financial Safeguards", () => {
  let authRepository: MemoryAuthRepository;
  let adminRepository: MemoryAdminRepository;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let adminCookie: string;

  beforeEach(async () => {
    authRepository = new MemoryAuthRepository();
    adminRepository = new MemoryAdminRepository();

    const adminId = "00000000-0000-4000-8000-000000000001";
    authRepository.users.set(adminId, {
      id: adminId,
      email: "admin@example.com",
      name: "관리자",
      passwordHash: await bcrypt.hash("admin-pass", 4),
      role: "ADMIN",
      status: "ACTIVE",
      helperStatus: null,
    });

    app = await buildApp({
      config: {
        apiPort: 4000,
        sessionTtlDays: 14,
        cookieSecure: false,
        webOrigins: ["http://localhost:3000"],
      },
      authRepository,
      adminRepository,
      logger: false,
    });


    const adminLoginRes = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "admin@example.com", password: "admin-pass" },
    });
    adminCookie = adminLoginRes.headers["set-cookie"] as string;
  });

  it("rejects activity log review with empty reason", async () => {
    const helper = await adminRepository.createHelper({
      name: "김도움",
      phone: "010-1234-5678",
      residenceRegion: "청도읍",
      serviceRegions: ["청도읍"],
    });
    const recipient = await adminRepository.createRecipient({
      name: "김아이",
      type: "CHILD",
      age: 7,
      region: "청도읍",
    });
    const req = await adminRepository.createRecipientHelpRequest(recipient.id, {
      careType: "PICKUP",
      requestedFor: "2026-08-10T08:00:00Z",
    });
    const log = await adminRepository.createActivityLogDirect({
      requestId: req.id,
      helperId: helper.id,
      recipientId: recipient.id,
      activityDate: "2026-08-10T08:00:00Z",
      startTime: "2026-08-10T08:00:00Z",
      endTime: "2026-08-10T09:00:00Z",
      careType: "PICKUP",
      activityType: "PICKUP",
      content: "등원",
    });

    const res = await app.inject({
      method: "POST",
      url: `/admin/activity-logs/${log.id}/reject`,
      headers: { cookie: adminCookie },
      payload: { reason: "   " },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("returns ACTIVITY_LOG_NOT_REVIEWABLE when approving non-pending activity log", async () => {
    const helper = await adminRepository.createHelper({
      name: "김도움",
      phone: "010-1234-5678",
      residenceRegion: "청도읍",
      serviceRegions: ["청도읍"],
    });
    const recipient = await adminRepository.createRecipient({
      name: "김아이",
      type: "CHILD",
      age: 7,
      region: "청도읍",
    });
    const req = await adminRepository.createRecipientHelpRequest(recipient.id, {
      careType: "PICKUP",
      requestedFor: "2026-08-10T08:00:00Z",
    });
    const log = await adminRepository.createActivityLogDirect({
      requestId: req.id,
      helperId: helper.id,
      recipientId: recipient.id,
      activityDate: "2026-08-10T08:00:00Z",
      startTime: "2026-08-10T08:00:00Z",
      endTime: "2026-08-10T09:00:00Z",
      careType: "PICKUP",
      activityType: "PICKUP",
      content: "등원",
    });

    // First approve
    const approveRes = await app.inject({
      method: "POST",
      url: `/admin/activity-logs/${log.id}/approve`,
      headers: { cookie: adminCookie },
    });
    expect(approveRes.statusCode).toBe(200);

    // Second approve should fail with ACTIVITY_LOG_NOT_REVIEWABLE
    const secondApprove = await app.inject({
      method: "POST",
      url: `/admin/activity-logs/${log.id}/approve`,
      headers: { cookie: adminCookie },
    });
    expect(secondApprove.statusCode).toBe(409);
    expect(secondApprove.json().error.reason).toBe("ACTIVITY_LOG_NOT_REVIEWABLE");
  });

  it("returns SETTLEMENT_REVERSAL_WOULD_NEGATE_BALANCE when cancelling settlement with paid withdrawals", async () => {
    await adminRepository.updateSettings({
      activityUnitPrice: 10000,
      totalBudget: 20000000,
      monthlyBudget: 3000000,
    });

    const helper = await adminRepository.createHelper({
      name: "김도움",
      phone: "010-1234-5678",
      residenceRegion: "청도읍",
      serviceRegions: ["청도읍"],
    });
    await adminRepository.completeEducation(helper.id);
    await adminRepository.activateHelper(helper.id);

    const recipient = await adminRepository.createRecipient({
      name: "김아이",
      type: "CHILD",
      age: 7,
      region: "청도읍",
    });
    const req = await adminRepository.createRecipientHelpRequest(recipient.id, {
      careType: "PICKUP",
      requestedFor: "2026-08-10T08:00:00Z",
    });
    const log = await adminRepository.createActivityLogDirect({
      requestId: req.id,
      helperId: helper.id,
      recipientId: recipient.id,
      activityDate: "2026-08-10T08:00:00Z",
      startTime: "2026-08-10T08:00:00Z",
      endTime: "2026-08-10T09:00:00Z",
      careType: "PICKUP",
      activityType: "PICKUP",
      content: "등원",
    });
    await adminRepository.approveActivityLog(log.id);

    const calc = await adminRepository.calculateSettlements("2026-08");
    const settlementId = calc.settlements[0]!.id;
    await adminRepository.approveSettlement(settlementId);

    const withdrawal = await adminRepository.createWithdrawalDirect({
      helperId: helper.id,
      amount: 10000,
    });
    await adminRepository.markWithdrawalPaid(withdrawal.id);

    const cancelRes = await app.inject({
      method: "POST",
      url: `/admin/settlements/${settlementId}/cancel`,
      headers: { cookie: adminCookie },
    });

    expect(cancelRes.statusCode).toBe(409);
    expect(cancelRes.json().error.reason).toBe("SETTLEMENT_REVERSAL_WOULD_NEGATE_BALANCE");
  });

  it("returns ACTIVE_HELPER_WORK_EXISTS when deactivating helper with active assignment", async () => {
    const helper = await adminRepository.createHelper({
      name: "김도움",
      phone: "010-1234-5678",
      residenceRegion: "청도읍",
      serviceRegions: ["청도읍"],
    });
    await adminRepository.completeEducation(helper.id);
    await adminRepository.activateHelper(helper.id);

    const recipient = await adminRepository.createRecipient({
      name: "김아이",
      type: "CHILD",
      age: 7,
      region: "청도읍",
    });

    await adminRepository.assignHelper(recipient.id, { helperId: helper.id });

    const deactivateRes = await app.inject({
      method: "POST",
      url: `/admin/helpers/${helper.id}/deactivate`,
      headers: { cookie: adminCookie },
      payload: { reason: "개인 사유" },
    });

    expect(deactivateRes.statusCode).toBe(409);
    expect(deactivateRes.json().error.reason).toBe("ACTIVE_HELPER_WORK_EXISTS");
  });

  it("completes full helper lifecycle APPLIED -> EDUCATED -> ACTIVE <-> INACTIVE", async () => {
    const createRes = await app.inject({
      method: "POST",
      url: "/admin/helpers",
      headers: { cookie: adminCookie },
      payload: {
        name: "새매니저",
        phone: "010-9999-8888",
        residenceRegion: "화양읍",
        serviceRegions: ["화양읍", "청도읍"],
        hasVehicle: true,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const helperId = createRes.json().id;
    expect(createRes.json().status).toBe("APPLIED");

    const eduRes = await app.inject({
      method: "POST",
      url: `/admin/helpers/${helperId}/complete-education`,
      headers: { cookie: adminCookie },
    });
    expect(eduRes.statusCode).toBe(200);
    expect(eduRes.json().status).toBe("EDUCATED");

    const actRes = await app.inject({
      method: "POST",
      url: `/admin/helpers/${helperId}/activate`,
      headers: { cookie: adminCookie },
    });
    expect(actRes.statusCode).toBe(200);
    expect(actRes.json().status).toBe("ACTIVE");

    const deactRes = await app.inject({
      method: "POST",
      url: `/admin/helpers/${helperId}/deactivate`,
      headers: { cookie: adminCookie },
    });
    expect(deactRes.statusCode).toBe(200);
    expect(deactRes.json().status).toBe("INACTIVE");
  });

  it("creates, updates, archives and restores a recipient", async () => {
    const createRes = await app.inject({
      method: "POST",
      url: "/admin/recipients",
      headers: { cookie: adminCookie },
      payload: {
        name: "박어르신",
        type: "ELDERLY",
        region: "청도읍",
        address: "청도읍 100",
        phone: "010-1111-2222",
        careNeeds: "가사 도움",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const recipientId = createRes.json().id;
    expect(createRes.json().name).toBe("박어르신");

    const updateRes = await app.inject({
      method: "PATCH",
      url: `/admin/recipients/${recipientId}`,
      headers: { cookie: adminCookie },
      payload: { careNeeds: "가사 도움 및 말벗" },
    });
    expect(updateRes.statusCode).toBe(200);
    expect(updateRes.json().careNeeds).toBe("가사 도움 및 말벗");

    const archiveRes = await app.inject({
      method: "POST",
      url: `/admin/recipients/${recipientId}/archive`,
      headers: { cookie: adminCookie },
    });
    expect(archiveRes.statusCode).toBe(200);
    expect(archiveRes.json().isArchived).toBe(true);

    const restoreRes = await app.inject({
      method: "POST",
      url: `/admin/recipients/${recipientId}/restore`,
      headers: { cookie: adminCookie },
    });
    expect(restoreRes.statusCode).toBe(200);
    expect(restoreRes.json().isArchived).toBe(false);
  });

  it("updates and retrieves system settings", async () => {
    const putRes = await app.inject({
      method: "PUT",
      url: "/admin/settings",
      headers: { cookie: adminCookie },
      payload: {
        activityUnitPrice: 12000,
        totalBudget: 25000000,
        monthlyBudget: 4000000,
      },
    });
    expect(putRes.statusCode).toBe(200);
    expect(putRes.json()).toMatchObject({
      activityUnitPrice: 12000,
      totalBudget: 25000000,
      monthlyBudget: 4000000,
    });
  });
});
