// Batuhan Utku Nalbant, 2022502012
import { assertEquals } from "@std/assert";
import { createApp, getSummaryNaive } from "../src/app.ts";
import { createDb, migrate } from "../src/db.ts";
import { users } from "../src/schema.ts";
import { eq } from "drizzle-orm";

async function freshTempDb() {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const dbInstance = createDb(`file:${file}`);
  await migrate(dbInstance);
  return dbInstance;
}

async function registerAndLogin(
  app: ReturnType<typeof createApp>,
  email: string,
) {
  const regRes = await app.request("/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "password123" }),
  });
  assertEquals(regRes.status, 201);

  const loginRes = await app.request("/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "password123" }),
  });
  assertEquals(loginRes.status, 200);
  const { token } = await loginRes.json();
  return token as string;
}

Deno.test("GET /api/me/summary requires auth and returns counts per status", async () => {
  const dbInstance = await freshTempDb();
  const app = createApp(dbInstance);

  const unauthRes = await app.request("/api/me/summary");
  assertEquals(unauthRes.status, 401);

  const token = await registerAndLogin(app, "summary@example.com");
  const [userRow] = await dbInstance.db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, "summary@example.com"));

  // Initially only the "Welcome!" task exists with default status "todo"
  const initialRes = await app.request("/api/me/summary", {
    headers: { authorization: `Bearer ${token}` },
  });
  assertEquals(initialRes.status, 200);
  assertEquals(await initialRes.json(), {
    todo: 1,
    "in-progress": 0,
    done: 0,
  });

  // Create an in-progress task and a done task
  const t2Res = await app.request("/api/tasks", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ title: "In progress task", status: "in-progress" }),
  });
  assertEquals(t2Res.status, 201);

  const t3Res = await app.request("/api/tasks", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ title: "Done task", status: "done" }),
  });
  assertEquals(t3Res.status, 201);

  const updatedRes = await app.request("/api/me/summary", {
    headers: { authorization: `Bearer ${token}` },
  });
  assertEquals(updatedRes.status, 200);
  const groupedSummary = await updatedRes.json();
  assertEquals(groupedSummary, {
    todo: 1,
    "in-progress": 1,
    done: 1,
  });

  const naiveSummary = await getSummaryNaive(dbInstance, userRow.id);
  assertEquals(naiveSummary, groupedSummary);
});
