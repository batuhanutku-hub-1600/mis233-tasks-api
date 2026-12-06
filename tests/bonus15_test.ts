// Batuhan Utku Nalbant, 2022502012
import { pathToFileURL } from "node:url";
import { assert, assertEquals } from "@std/assert";
import { createApp } from "../src/app.ts";
import { createDb, migrate } from "../src/db.ts";

Deno.test("Bonus 15: 6th login after 5 failures within a minute returns 429 and Retry-After even with valid password", async () => {
  const tempFile = await Deno.makeTempFile({ suffix: ".db" });
  const dbInstance = createDb(pathToFileURL(tempFile).href);
  await migrate(dbInstance);
  const app = createApp(dbInstance);

  try {
    const email = "ratelimit15@example.com";
    const rightPassword = "CorrectPassword123!";
    const wrongPassword = "WrongPassword123!";

    const regRes = await app.request("/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: rightPassword }),
    });
    assertEquals(regRes.status, 201);

    for (let i = 0; i < 5; i++) {
      const failRes = await app.request("/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: wrongPassword }),
      });
      assertEquals(failRes.status, 401);
    }

    const sixthRes = await app.request("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: rightPassword }),
    });
    assertEquals(sixthRes.status, 429);

    const retryAfter = sixthRes.headers.get("Retry-After");
    assert(retryAfter !== null, "Retry-After header should be present");
    const retrySec = Number(retryAfter);
    assert(Number.isFinite(retrySec) && retrySec > 0 && retrySec <= 60);
  } finally {
    await Deno.remove(tempFile).catch(() => {});
  }
});
