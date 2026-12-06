// Batuhan Utku Nalbant, 2022502012
import { z } from "zod";

const AppEnvSchema = z.enum(["development", "test", "production"]);

const DEFAULT_DEV_JWT_SECRET = "dev-only-secret-change-in-production";

const RawConfigSchema = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(8000),
    DATABASE_URL: z.string().trim().optional(),
    TURSO_AUTH_TOKEN: z.string().trim().optional(),
    JWT_SECRET: z.string().trim().optional(),
    APP_ENV: AppEnvSchema.default("development"),
  })
  .superRefine((cfg, ctx) => {
    const appEnv = cfg.APP_ENV;
    const dbUrl = cfg.DATABASE_URL?.trim() || "";
    const jwtSecret = cfg.JWT_SECRET?.trim() || "";

    if (appEnv === "production") {
      if (!dbUrl) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["DATABASE_URL"],
          message: "DATABASE_URL is required in production",
        });
      }
      if (
        !jwtSecret || jwtSecret === "dev-secret" ||
        jwtSecret === DEFAULT_DEV_JWT_SECRET
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["JWT_SECRET"],
          message:
            "JWT_SECRET must be set to a non-default secret in production",
        });
      }
    } else if (
      jwtSecret && jwtSecret.length < 8 && jwtSecret !== "dev-secret"
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["JWT_SECRET"],
        message: "JWT_SECRET must be at least 8 characters",
      });
    }
  });

export type AppConfig = {
  port: number;
  databaseUrl: string;
  tursoAuthToken?: string;
  jwtSecret: string;
  appEnv: z.infer<typeof AppEnvSchema>;
};

export function loadConfig(
  envSource: Record<string, string | undefined> = Deno.env.toObject(),
): AppConfig {
  const parsed = RawConfigSchema.safeParse({
    PORT: envSource.PORT,
    DATABASE_URL: envSource.DATABASE_URL,
    TURSO_AUTH_TOKEN: envSource.TURSO_AUTH_TOKEN,
    JWT_SECRET: envSource.JWT_SECRET,
    APP_ENV: envSource.APP_ENV,
  });

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "config"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid configuration: ${details}`);
  }

  const databaseUrl = parsed.data.DATABASE_URL?.trim() || ":memory:";
  const tursoAuthToken = parsed.data.TURSO_AUTH_TOKEN?.trim() || undefined;
  const jwtSecret = parsed.data.JWT_SECRET?.trim() || DEFAULT_DEV_JWT_SECRET;

  return {
    port: parsed.data.PORT,
    databaseUrl,
    tursoAuthToken,
    jwtSecret,
    appEnv: parsed.data.APP_ENV,
  };
}

let cachedConfig: AppConfig | null = null;

export function getConfig(): AppConfig {
  if (!cachedConfig) {
    cachedConfig = loadConfig();
  }
  return cachedConfig;
}

export function resetConfigCache(): void {
  cachedConfig = null;
}
