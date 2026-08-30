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

describe("Admin Read API", () => {
  let authRepository: MemoryAuthRepository;
  let adminRepository: MemoryAdminRepository;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let adminCookie: string;
  let requesterCookie: string;

  beforeEach(async () => {
    authRepository = new MemoryAuthRepository();
    adminRepository = new MemoryAdminRepository();

    const adminId = "00000000-0000-4000-8000-000000000001";
    const requesterId = "00000000-0000-4000-8000-000000000002";
    const helperId = "00000000-0000-4000-8000-000000000003";

    authRepository.users.set(adminId, {
      id: adminId,
      email: "admin@example.com",
      name: "관리자",
      passwordHash: await bcrypt.hash("admin-pass", 4),
      role: "ADMIN",
      status: "ACTIVE",
      helperStatus: null,
    });

    authRepository.users.set(requesterId, {
      id: requesterId,
      email: "requester@example.com",
      name: "요청자",
      passwordHash: await bcrypt.hash("requester-pass", 4),
      role: "REQUESTER",
      status: "ACTIVE",
      helperStatus: null,
    });

    authRepository.users.set(helperId, {
      id: helperId,
      email: "helper@example.com",
      name: "김도움",
      passwordHash: await bcrypt.hash("helper-pass", 4),
      role: "HELPER",
      status: "ACTIVE",
      helperStatus: "ACTIVE",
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

    const requesterLoginRes = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "requester@example.com", password: "requester-pass" },
    });
    requesterCookie = requesterLoginRes.headers["set-cookie"] as string;
  });

  it("returns 401 UNAUTHENTICATED when accessing /admin/* without session", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/admin/helpers",
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({
      error: { code: "UNAUTHENTICATED" },
    });
  });

  it("returns 403 FORBIDDEN when accessed by non-admin role", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/admin/helpers",
      headers: { cookie: requesterCookie },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({
      error: { code: "FORBIDDEN" },
    });
  });

  it("returns recipients list with pagination envelope", async () => {
    await adminRepository.createRecipient({
      name: "김아동",
      type: "CHILD",
      age: 9,
      region: "청도읍",
      phone: "010-2222-0004",
    });

    const res = await app.inject({
      method: "GET",
      url: "/admin/recipients?unassignedOnly=true&limit=20",
      headers: { cookie: adminCookie },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({
          name: "김아동",
          type: "CHILD",
          age: 9,
          phone: "010-2222-0004",
        }),
      ]),
      pageInfo: { nextCursor: null, hasMore: false },
    });
  });

  it("returns budget dashboard metrics", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/admin/dashboard/budget?month=2026-08",
      headers: { cookie: adminCookie },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      month: "2026-08",
      overall: expect.objectContaining({
        totalBudget: 20000000,
      }),
      monthly: expect.objectContaining({
        monthlyBudget: 3000000,
      }),
    });
  });

  it("returns helpers dashboard with regional stats", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/admin/dashboard/helpers?month=2026-08",
      headers: { cookie: adminCookie },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      month: "2026-08",
      activeHelperCount: expect.any(Number),
      helperPayments: expect.any(Array),
      regions: expect.any(Array),
    });
  });

  it("returns 404 NOT_FOUND for non-existent recipient detail", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/admin/recipients/00000000-0000-4000-8000-000000000999",
      headers: { cookie: adminCookie },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({
      error: { code: "NOT_FOUND" },
    });
  });
});
