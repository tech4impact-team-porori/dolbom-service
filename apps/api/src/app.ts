import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import Fastify from "fastify";
import { ZodError } from "zod";

import type { AppConfig, RuntimeConfig } from "./config.js";
import { AppError } from "./lib/errors.js";
import {
  PrismaAdminRepository,
  type AdminRepository,
} from "./modules/admin/admin-repository.js";
import { registerAdminRoutes } from "./modules/admin/admin-routes.js";
import { PrismaAuthRepository, type AuthRepository } from "./modules/auth/auth-repository.js";
import { registerAuthRoutes } from "./modules/auth/auth-routes.js";
import { registerHealthRoutes } from "./modules/health/health-routes.js";
import { createPrismaClient } from "./plugins/prisma.js";

interface BuildAppOptions {
  config: AppConfig | RuntimeConfig;
  authRepository?: AuthRepository;
  adminRepository?: AdminRepository;
  logger?: boolean;
}

export async function buildApp(options: BuildAppOptions) {
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            redact: [
              "req.headers.authorization",
              "req.headers.cookie",
              "req.body.password",
              "res.headers.set-cookie",
            ],
          },
  });

  app.decorateRequest("auth", null);
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body: string, done) => {
    if (!body || body.trim() === "") {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(body));
    } catch (err) {
      done(err as Error, undefined);
    }
  });
  await app.register(cookie);
  await app.register(cors, {
    credentials: true,
    origin: options.config.webOrigins,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  });

  let repository = options.authRepository;
  let adminRepository = options.adminRepository;

  if (!repository || !adminRepository) {
    if ("databaseUrl" in options.config) {
      const prisma = createPrismaClient(options.config.databaseUrl);
      if (!repository) {
        repository = new PrismaAuthRepository(prisma);
      }
      if (!adminRepository) {
        adminRepository = new PrismaAdminRepository(prisma);
      }
      app.addHook("onClose", async () => {
        await prisma.$disconnect();
      });
    } else {
      if (!repository) {
        throw new Error("databaseUrl is required when no auth repository is supplied.");
      }
      if (!adminRepository) {
        const { MemoryAdminRepository } = await import("./modules/admin/admin-repository.js");
        adminRepository = new MemoryAdminRepository();
      }
    }
  }


  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({
        error: {
          code: error.code,
          ...(error.reason ? { reason: error.reason } : {}),
          message: error.message,
        },
      });
    }

    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: { code: "VALIDATION_ERROR", message: "The request is invalid." },
      });
    }
    request.log.error(error);
    return reply.status(500).send({
      error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred." },
    });
  });

  await registerHealthRoutes(app);
  await registerAuthRoutes(app, repository, options.config);
  await registerAdminRoutes(app, adminRepository, repository);
  await app.ready();
  return app;
}

