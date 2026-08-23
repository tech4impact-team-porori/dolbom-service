import bcrypt from "bcryptjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import type {
  AuthRepository,
  AuthSessionRecord,
  AuthUserRecord,
  CreateSessionInput,
} from "../src/modules/auth/auth-repository.js";

const helperId = "10000000-0000-4000-8000-000000000001";
const disabledId = "10000000-0000-4000-8000-000000000002";

class MemoryAuthRepository implements AuthRepository {
  users = new Map<string, AuthUserRecord>();
  sessions = new Map<string, AuthSessionRecord>();

  async findUserByEmail(email: string) {
    return [...this.users.values()].find((user) => user.email === email) ?? null;
  }

  async createSession(input: CreateSessionInput) {
    const user = [...this.users.values()].find((candidate) => candidate.id === input.userId);
    if (!user) throw new Error("Test session user not found");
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
    return [...this.sessions.values()].find((session) => session.tokenHash === tokenHash) ?? null;
  }

  async revokeSession(sessionId: string, revokedAt: Date) {
    const session = this.sessions.get(sessionId);
    if (session) session.revokedAt = revokedAt;
  }

  async touchSession() {}
}

describe("Darori authentication", () => {
  let repository: MemoryAuthRepository;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeEach(async () => {
    repository = new MemoryAuthRepository();
    repository.users.set(helperId, {
      id: helperId,
      email: "helper@example.com",
      name: "김도움",
      passwordHash: await bcrypt.hash("correct-password", 4),
      role: "HELPER",
      status: "ACTIVE",
      helperStatus: "ACTIVE",
    });
    repository.users.set(disabledId, {
      id: disabledId,
      email: "disabled@example.com",
      name: "중지 사용자",
      passwordHash: await bcrypt.hash("correct-password", 4),
      role: "REQUESTER",
      status: "DISABLED",
      helperStatus: null,
    });

    app = await buildApp({
      authRepository: repository,
      config: {
        apiPort: 4000,
        webOrigins: ["http://localhost:8081"],
        sessionTtlDays: 14,
        cookieSecure: false,
      },
      logger: false,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it("returns helper identity and a native token for valid helper credentials", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/auth/login",
      headers: { "x-darori-platform": "native" },
      payload: { email: "  HELPER@EXAMPLE.COM ", password: "correct-password" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      user: {
        id: helperId,
        email: "helper@example.com",
        name: "김도움",
        role: "HELPER",
      },
      helper: { status: "ACTIVE" },
      sessionToken: expect.any(String),
    });
    expect(response.json().sessionToken.length).toBeGreaterThanOrEqual(43);
    expect([...repository.sessions.values()][0]?.tokenHash).not.toBe(response.json().sessionToken);
    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  it("returns the predictable error envelope for a wrong password", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "helper@example.com", password: "wrong-password" },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: {
        code: "INVALID_CREDENTIALS",
        message: "Email or password is incorrect.",
      },
    });
  });

  it("restores the current helper from both bearer and web-cookie sessions", async () => {
    const nativeLogin = await app.inject({
      method: "POST",
      url: "/auth/login",
      headers: { "x-darori-platform": "native" },
      payload: { email: "helper@example.com", password: "correct-password" },
    });
    const nativeMe = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization: `Bearer ${nativeLogin.json().sessionToken}` },
    });

    const webLogin = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "helper@example.com", password: "correct-password" },
    });
    const setCookie = webLogin.headers["set-cookie"];
    const cookie = (Array.isArray(setCookie) ? setCookie[0] : setCookie)?.split(";")[0];
    const webMe = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { cookie },
    });

    expect(nativeMe.statusCode).toBe(200);
    expect(nativeMe.json()).toMatchObject({ user: { id: helperId, role: "HELPER" } });
    expect(webLogin.json()).not.toHaveProperty("sessionToken");
    expect(cookie).toMatch(/^darori_session=/);
    expect(webMe.statusCode).toBe(200);
    expect(webMe.json()).toMatchObject({ user: { id: helperId, role: "HELPER" } });
  });

  it("rejects missing and invalid sessions", async () => {
    const missing = await app.inject({ method: "GET", url: "/auth/me" });
    const invalid = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization: "Bearer invalid-session" },
    });

    expect(missing.statusCode).toBe(401);
    expect(invalid.statusCode).toBe(401);
    expect(invalid.json().error.code).toBe("UNAUTHENTICATED");
  });

  it("revokes the current session on logout", async () => {
    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      headers: { "x-darori-platform": "native" },
      payload: { email: "helper@example.com", password: "correct-password" },
    });
    const authorization = `Bearer ${login.json().sessionToken}`;

    const logout = await app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { authorization },
    });
    const afterLogout = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization },
    });

    expect(logout.statusCode).toBe(204);
    expect([...repository.sessions.values()][0]?.revokedAt).toBeInstanceOf(Date);
    expect(afterLogout.statusCode).toBe(401);
  });

  it("blocks a disabled user at login and when an existing session is used", async () => {
    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "disabled@example.com", password: "correct-password" },
    });

    const rawToken = "disabled-user-session-token";
    const { hashSessionToken } = await import("../src/lib/session-token.js");
    await repository.createSession({
      userId: disabledId,
      tokenHash: hashSessionToken(rawToken),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const session = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization: `Bearer ${rawToken}` },
    });

    expect(login.statusCode).toBe(403);
    expect(login.json().error.code).toBe("USER_DISABLED");
    expect(session.statusCode).toBe(403);
    expect(session.json().error.code).toBe("USER_DISABLED");
  });

  it("uses session identity even when the client supplies conflicting identity headers", async () => {
    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      headers: { "x-darori-platform": "native" },
      payload: { email: "helper@example.com", password: "correct-password" },
    });

    const response = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: {
        authorization: `Bearer ${login.json().sessionToken}`,
        "x-user-id": disabledId,
        "x-role": "ADMIN",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().user).toMatchObject({ id: helperId, role: "HELPER" });
  });

  it("exposes a database-independent health endpoint", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });
});
