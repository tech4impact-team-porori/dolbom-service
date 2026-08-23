import type { UserRole } from "@darori/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import { AppError } from "../lib/errors.js";
import { hashSessionToken } from "../lib/session-token.js";
import type { AuthRepository, AuthSessionRecord, AuthUserRecord } from "../modules/auth/auth-repository.js";

export interface AuthContext {
  session: AuthSessionRecord;
  user: AuthUserRecord;
  rawToken: string;
}

declare module "fastify" {
  interface FastifyRequest {
    auth: AuthContext | null;
  }
}

function readRawToken(request: FastifyRequest) {
  const authorization = request.headers.authorization;
  if (authorization?.startsWith("Bearer ")) {
    return authorization.slice("Bearer ".length).trim() || null;
  }
  return request.cookies.darori_session ?? null;
}

export function requireAuth(repository: AuthRepository) {
  return async function authenticate(request: FastifyRequest, _reply: FastifyReply) {
    const rawToken = readRawToken(request);
    if (!rawToken) {
      throw new AppError(401, "UNAUTHENTICATED", "Authentication is required.");
    }

    const session = await repository.findSessionByTokenHash(hashSessionToken(rawToken));
    const now = new Date();
    if (!session || session.revokedAt || session.expiresAt <= now) {
      throw new AppError(401, "UNAUTHENTICATED", "Authentication is required.");
    }
    if (session.user.status !== "ACTIVE") {
      throw new AppError(403, "USER_DISABLED", "This user account is disabled.");
    }

    request.auth = { session, user: session.user, rawToken };
    await repository.touchSession(session.id, now);
  };
}

export function requireAnyRole(roles: readonly UserRole[]) {
  return async function authorize(request: FastifyRequest) {
    if (!request.auth) {
      throw new AppError(401, "UNAUTHENTICATED", "Authentication is required.");
    }
    if (!roles.includes(request.auth.user.role)) {
      throw new AppError(403, "FORBIDDEN", "You do not have access to this resource.");
    }
  };
}

export function requireRole(role: UserRole) {
  return requireAnyRole([role]);
}
