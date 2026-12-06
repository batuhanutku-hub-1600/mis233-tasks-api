// Batuhan Utku Nalbant, 2022502012
import { assertEquals } from "@std/assert";
import { createApp } from "../src/app.ts";
import { createDb, migrate } from "../src/db.ts";

Deno.test("Bonus 13: /ws with missing or bad token returns 401 before upgrading", async () => {
  const dbInstance = createDb(":memory:");
  await migrate(dbInstance);
  const app = createApp(dbInstance);

  const noTokenRes = await app.request("/ws");
  assertEquals(noTokenRes.status, 401);

  const badTokenRes = await app.request("/ws?token=invalid.jwt.token");
  assertEquals(badTokenRes.status, 401);
});
