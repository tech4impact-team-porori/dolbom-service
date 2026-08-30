import type { FastifyReply, FastifyRequest } from "fastify";

import { AppError } from "../lib/errors.js";
import type { AuthRepository } from "../modules/auth/auth-repository.js";
import { requireAuth } from "./auth.js";

export function requireAdmin(repository: AuthRepository) {
  const authenticate = requireAuth(repository);
  return async function authorizeAdmin(request: FastifyRequest, reply: FastifyReply) {
    await authenticate(request, reply);
    if (!request.auth || request.auth.user.role !== "ADMIN") {
      throw new AppError(403, "FORBIDDEN", "Administrator role required.");
    }
  };
}
