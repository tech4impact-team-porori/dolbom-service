import { z } from "zod";
import { config as loadEnvironmentFile } from "dotenv";

loadEnvironmentFile({
  path: new URL("../../../.env", import.meta.url),
  quiet: true,
});

const EnvironmentSchema = z.object({
  DATABASE_URL: z.string().min(1),
  API_PORT: z.coerce.number().int().positive().default(4000),
  PORT: z.coerce.number().int().positive().optional(),
  WEB_ORIGIN: z.string().default("http://localhost:8081,http://localhost:3000,http://127.0.0.1:3000"),

  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(14),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
});

export interface AppConfig {
  apiPort: number;
  webOrigins: string[];
  sessionTtlDays: number;
  cookieSecure: boolean;
}

export interface RuntimeConfig extends AppConfig {
  databaseUrl: string;
}

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const parsed = EnvironmentSchema.parse(environment);
  return {
    databaseUrl: parsed.DATABASE_URL,
    apiPort: parsed.PORT ?? parsed.API_PORT,
    webOrigins: parsed.WEB_ORIGIN.split(",").map((origin) => origin.trim()).filter(Boolean),
    sessionTtlDays: parsed.SESSION_TTL_DAYS,
    cookieSecure: parsed.COOKIE_SECURE,
  };
}
