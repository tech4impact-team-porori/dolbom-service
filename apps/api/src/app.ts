import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import Fastify from "fastify";
import { ZodError } from "zod";

import type { AppConfig, RuntimeConfig } from "./config.js";
import { AppError } from "./lib/errors.js";
import { PrismaAuthRepository, type AuthRepository } from "./modules/auth/auth-repository.js";
import { registerAuthRoutes } from "./modules/auth/auth-routes.js";
import { registerHealthRoutes } from "./modules/health/health-routes.js";
import { createPrismaClient } from "./plugins/prisma.js";

interface BuildAppOptions {
  config: AppConfig | RuntimeConfig;
  authRepository?: AuthRepository;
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
  await app.register(cookie);
  await app.register(cors, {
    credentials: true,
    origin: options.config.webOrigins,
  });

  let repository = options.authRepository;
  if (!repository) {
    if (!("databaseUrl" in options.config)) {
      throw new Error("databaseUrl is required when no auth repository is supplied.");
    }
    const prisma = createPrismaClient(options.config.databaseUrl);
    repository = new PrismaAuthRepository(prisma);
    app.addHook("onClose", async () => {
      await prisma.$disconnect();
    });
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
  await app.ready();
  return app;
}
