// Batuhan Utku Nalbant, 2022502012
import { pathToFileURL } from "node:url";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { sql } from "drizzle-orm";
import { createApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { createDb, migrate } from "../src/db.ts";

Deno.test("Bonus 11: /healthz answers 200 and /readyz answers 200 when DB is up and 503 when down", async () => {
  const tempFile = await Deno.makeTempFile({ suffix: ".db" });
  const dbUrl = pathToFileURL(tempFile).href;
  const dbInstance = createDb(dbUrl);
  await migrate(dbInstance);
  const app = createApp(dbInstance);

  const origErr = console.error;
  console.error = () => {};

  try {
    const healthRes = await app.request("/healthz");
    assertEquals(healthRes.status, 200);
    assertEquals(await healthRes.json(), { ok: true });

    const readyUpRes = await app.request("/readyz");
    assertEquals(readyUpRes.status, 200);
    assertEquals(await readyUpRes.json(), { ready: true });

    // Force SELECT 1 failure to verify 503 readiness response
    await dbInstance.db.run(sql`DROP TABLE tasks`);
    const brokenDb = Object.assign(
      Object.create(Object.getPrototypeOf(dbInstance.db)),
      dbInstance.db,
      {
        run: () => Promise.reject(new Error("db unavailable")),
      },
    );
    const brokenApp = createApp({
      ...dbInstance,
      db: brokenDb,
    });
    const readyDownRes = await brokenApp.request("/readyz");
    assertEquals(readyDownRes.status, 503);
    assertEquals(await readyDownRes.json(), { ready: false });
  } finally {
    console.error = origErr;
    await Deno.remove(tempFile).catch(() => {});
  }
});

Deno.test("Bonus 11: loadConfig validates config and rejects bad config or dev-secret in production", () => {
  const valid = loadConfig({
    PORT: "8080",
    DATABASE_URL: "file:./data/app.db",
    JWT_SECRET: "strong-secret-value-123",
    APP_ENV: "production",
  });
  assertEquals(valid.port, 8080);
  assertEquals(valid.databaseUrl, "file:./data/app.db");
  assertEquals(valid.appEnv, "production");

  assertThrows(
    () =>
      loadConfig({
        PORT: "8000",
        DATABASE_URL: "",
        JWT_SECRET: "strong-secret-value-123",
        APP_ENV: "production",
      }),
    Error,
    "DATABASE_URL",
  );

  assertThrows(
    () =>
      loadConfig({
        PORT: "99999",
        DATABASE_URL: "file:./data/app.db",
        JWT_SECRET: "strong-secret-value-123",
        APP_ENV: "development",
      }),
    Error,
    "PORT",
  );

  assertThrows(
    () =>
      loadConfig({
        PORT: "8000",
        DATABASE_URL: "file:./data/app.db",
        JWT_SECRET: "dev-secret",
        APP_ENV: "production",
      }),
    Error,
    "JWT_SECRET",
  );
});

Deno.test("Bonus 11: startup rejects invalid config via deno task start:prod with dev-secret", async () => {
  const cmd = new Deno.Command("deno", {
    args: ["run", "-A", "src/main.ts"],
    env: {
      ...Deno.env.toObject(),
      PORT: "8000",
      DATABASE_URL: "file:./data/app.db",
      JWT_SECRET: "dev-secret",
      APP_ENV: "production",
    },
    stdout: "piped",
    stderr: "piped",
  });

  const { code, stderr } = await cmd.output();
  assert(code !== 0);
  const errText = new TextDecoder().decode(stderr);
  assert(
    errText.includes("JWT_SECRET") || errText.includes("Invalid configuration"),
  );
});
