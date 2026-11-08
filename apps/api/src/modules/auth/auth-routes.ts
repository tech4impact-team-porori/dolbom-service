import { LoginRequestSchema, LoginResponseSchema, MeResponseSchema } from "@darori/contracts";
import type { FastifyInstance } from "fastify";

import type { AppConfig } from "../../config.js";
import { AppError } from "../../lib/errors.js";
import { verifyPassword } from "../../lib/password.js";
import { generateSessionToken, hashSessionToken } from "../../lib/session-token.js";
import { requireAuth } from "../../plugins/auth.js";
import type { AuthRepository, AuthUserRecord } from "./auth-repository.js";

const SESSION_COOKIE = "darori_session";

function publicIdentity(user: AuthUserRecord) {
  const response = {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    },
    ...(user.role === "HELPER" && user.helperStatus
      ? { helper: { status: user.helperStatus } }
      : {}),
  };
  return MeResponseSchema.parse(response);
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  repository: AuthRepository,
  config: AppConfig,
) {
  const authenticate = requireAuth(repository);

  app.post("/auth/login", async (request, reply) => {
    const parsed = LoginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "The login request is invalid.");
    }

    const user = await repository.findUserByEmail(parsed.data.email);
    if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
    }
    if (user.status !== "ACTIVE") {
      throw new AppError(403, "USER_DISABLED", "This user account is disabled.");
    }

    const rawToken = generateSessionToken();
    const expiresAt = new Date(Date.now() + config.sessionTtlDays * 24 * 60 * 60 * 1000);
    await repository.createSession({
      userId: user.id,
      tokenHash: hashSessionToken(rawToken),
      expiresAt,
    });

    const isNative = request.headers["x-darori-platform"] === "native";
    if (!isNative) {
      reply.setCookie(SESSION_COOKIE, rawToken, {
        httpOnly: true,
        sameSite: config.cookieSecure ? "none" : "lax",
        secure: config.cookieSecure,
        partitioned: config.cookieSecure,
        path: "/",
        expires: expiresAt,
      });
    }

    const body = {
      ...publicIdentity(user),
      ...(isNative ? { sessionToken: rawToken } : {}),
    };
    return reply.send(LoginResponseSchema.parse(body));
  });

  app.get("/auth/me", { preHandler: authenticate }, async (request) => {
    return publicIdentity(request.auth!.user);
  });

  app.post("/auth/logout", { preHandler: authenticate }, async (request, reply) => {
    await repository.revokeSession(request.auth!.session.id, new Date());
    reply.clearCookie(SESSION_COOKIE, {
      httpOnly: true,
      sameSite: config.cookieSecure ? "none" : "lax",
      secure: config.cookieSecure,
      partitioned: config.cookieSecure,
      path: "/",
    });
    return reply.status(204).send();
  });
}
