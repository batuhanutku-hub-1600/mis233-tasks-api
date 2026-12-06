// Batuhan Utku Nalbant, 2022502012
import { pathToFileURL } from "node:url";
import { assert, assertEquals } from "@std/assert";
import { sql } from "drizzle-orm";
import { createApp } from "../src/app.ts";
import { createDb, migrate } from "../src/db.ts";

Deno.test("Bonus 10: sets x-request-id header, logs JSON without secrets, and includes requestId in 404/500", async () => {
  const tempFile = await Deno.makeTempFile({ suffix: ".db" });
  const dbUrl = pathToFileURL(tempFile).href;
  const dbInstance = createDb(dbUrl);
  await migrate(dbInstance);
  const app = createApp(dbInstance);

  const secretPassword = "SuperSecretPassword123!";
  const loggedLines: string[] = [];
  const origLog = console.log;
  const origErr = console.error;

  console.log = (...args: unknown[]) => {
    loggedLines.push(args.map((a) => String(a)).join(" "));
  };
  console.error = () => {};

  try {
    // 1. Register with password -> header present, no password in log
    const regRes = await app.request("/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "logger@example.com",
        password: secretPassword,
      }),
    });
    assertEquals(regRes.status, 201);
    const regReqId = regRes.headers.get("x-request-id");
    assert(regReqId && regReqId.length > 0);

    // 2. Login -> receive token, verify token not in log
    const loginRes = await app.request("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "logger@example.com",
        password: secretPassword,
      }),
    });
    assertEquals(loginRes.status, 200);
    const { token } = await loginRes.json();
    assert(typeof token === "string" && token.length > 0);

    // 3. 404 response includes matching x-request-id and body.requestId
    const notFoundRes = await app.request("/non-existent-route");
    assertEquals(notFoundRes.status, 404);
    const nfHeaderId = notFoundRes.headers.get("x-request-id");
    const nfBody = await notFoundRes.json();
    assert(nfHeaderId && nfHeaderId.length > 0);
    assertEquals(nfBody.requestId, nfHeaderId);

    // 4. 500 response includes matching x-request-id and body.requestId
    await dbInstance.db.run(sql`DROP TABLE tasks`);
    const errRes = await app.request("/api/tasks", {
      headers: { Authorization: `Bearer ${token}` },
    });
    assertEquals(errRes.status, 500);
    const errHeaderId = errRes.headers.get("x-request-id");
    const errBody = await errRes.json();
    assert(errHeaderId && errHeaderId.length > 0);
    assertEquals(errBody.requestId, errHeaderId);

    // Verify JSON log lines and no secret leakage
    assert(loggedLines.length >= 4);
    for (const line of loggedLines) {
      const parsed = JSON.parse(line);
      assert(typeof parsed.requestId === "string");
      assert(typeof parsed.method === "string");
      assert(typeof parsed.path === "string");
      assert(typeof parsed.status === "number");
      assert(typeof parsed.ms === "number");
      assert(!line.includes(secretPassword));
      assert(!line.includes(token));
      assert(!line.toLowerCase().includes("password"));
      assert(!line.toLowerCase().includes("authorization"));
    }
  } finally {
    console.log = origLog;
    console.error = origErr;
    await Deno.remove(tempFile).catch(() => {});
  }
});
