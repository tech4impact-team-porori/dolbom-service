import { config as loadEnvironmentFile } from "dotenv";
import { defineConfig, env } from "prisma/config";

loadEnvironmentFile({
  path: new URL("../../.env", import.meta.url),
  quiet: true,
});

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    url: env("DATABASE_URL"),
  },
});
