// Batuhan Utku Nalbant, 2022502012
import { assertEquals } from "@std/assert";
import { createApp } from "../src/app.ts";
import { createDb, migrate } from "../src/db.ts";
import { users } from "../src/schema.ts";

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

Deno.test("soft delete hides task from list and lookup, restore brings it back", async () => {
  const dbInstance = await freshTempDb();
  const app = createApp(dbInstance);
  const token = await registerAndLogin(app, "softdelete@example.com");

  const createRes = await app.request("/api/tasks", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ title: "Temporary task" }),
  });
  assertEquals(createRes.status, 201);
  const created = await createRes.json();

  // Restore before deleting should return 404
  const restoreNotDeletedRes = await app.request(
    `/api/tasks/${created.id}/restore`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    },
  );
  assertEquals(restoreNotDeletedRes.status, 404);

  // Soft-delete task
  const delRes = await app.request(`/api/tasks/${created.id}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}` },
  });
  assertEquals(delRes.status, 200);

  // Deleted task should not appear in GET /api/tasks
  const listAfterDelRes = await app.request("/api/tasks", {
    headers: { authorization: `Bearer ${token}` },
  });
  assertEquals(listAfterDelRes.status, 200);
  const listAfterDel = await listAfterDelRes.json();
  assertEquals(
    listAfterDel.some((t: { id: number }) => t.id === created.id),
    false,
  );

  // Deleted task lookup by id should return 404
  const getAfterDelRes = await app.request(`/api/tasks/${created.id}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assertEquals(getAfterDelRes.status, 404);

  // Restore task
  const restoreRes = await app.request(`/api/tasks/${created.id}/restore`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
  });
  assertEquals(restoreRes.status, 200);
  const restored = await restoreRes.json();
  assertEquals(restored.id, created.id);
  assertEquals(restored.deletedAt, null);

  // Restored task appears again in GET /api/tasks
  const listAfterRestoreRes = await app.request("/api/tasks", {
    headers: { authorization: `Bearer ${token}` },
  });
  assertEquals(listAfterRestoreRes.status, 200);
  const listAfterRestore = await listAfterRestoreRes.json();
  assertEquals(
    listAfterRestore.some((t: { id: number }) => t.id === created.id),
    true,
  );
});

Deno.test("registration rolls back user insert when welcome task insert throws", async () => {
  const dbInstance = await freshTempDb();
  const app = createApp(dbInstance, { failWelcomeTaskInTest: true });

  const res = await app.request("/auth/register", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-test-fail-welcome": "1",
    },
    body: JSON.stringify({
      email: "rollback@example.com",
      password: "password123",
    }),
  });
  assertEquals(res.status, 500);

  const remainingUsers = await dbInstance.db.select().from(users);
  assertEquals(remainingUsers.length, 0);
});
