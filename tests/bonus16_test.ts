// Batuhan Utku Nalbant, 2022502012
import { pathToFileURL } from "node:url";
import { assert, assertEquals } from "@std/assert";
import { eq } from "drizzle-orm";
import { createApp } from "../src/app.ts";
import { createDb, migrate } from "../src/db.ts";
import { tasks } from "../src/schema.ts";

async function registerAndLogin(
  app: ReturnType<typeof createApp>,
  email: string,
  password: string,
): Promise<{ userId: number; token: string }> {
  const regRes = await app.request("/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assertEquals(regRes.status, 201);
  const regBody = await regRes.json();

  const loginRes = await app.request("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assertEquals(loginRes.status, 200);
  const loginBody = await loginRes.json();

  return { userId: regBody.id as number, token: loginBody.token as string };
}

Deno.test("Bonus 16: KV cache hit avoids stale DB read, invalidates on update/delete, and scopes by userId", async () => {
  const tempDbFile = await Deno.makeTempFile({ suffix: ".db" });
  const tempKvFile = await Deno.makeTempFile({ suffix: ".sqlite3" });
  const dbInstance = createDb(pathToFileURL(tempDbFile).href);
  await migrate(dbInstance);
  const kv = await Deno.openKv(tempKvFile);
  const app = createApp(dbInstance, { kv });

  try {
    const userA = await registerAndLogin(
      app,
      "kv_user_a@example.com",
      "Password123!",
    );
    const userB = await registerAndLogin(
      app,
      "kv_user_b@example.com",
      "Password123!",
    );

    const createResA = await app.request("/api/tasks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({ title: "Original A task", status: "todo" }),
    });
    assertEquals(createResA.status, 201);
    const createdA = await createResA.json();

    const createResB = await app.request("/api/tasks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userB.token}`,
      },
      body: JSON.stringify({ title: "User B own task", status: "in-progress" }),
    });
    assertEquals(createResB.status, 201);
    const createdB = await createResB.json();
    assert(createdA.id !== createdB.id);

    // 1. First GET populates KV cache from DB; second GET hits KV cache
    const firstGetA = await app.request(`/api/tasks/${createdA.id}`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assertEquals(firstGetA.status, 200);
    assertEquals((await firstGetA.json()).title, "Original A task");

    // Mutate DB row directly behind the cache to prove the second GET serves from KV
    await dbInstance.db
      .update(tasks)
      .set({ title: "Direct DB bypass title" })
      .where(eq(tasks.id, createdA.id));

    const secondGetA = await app.request(`/api/tasks/${createdA.id}`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assertEquals(secondGetA.status, 200);
    assertEquals((await secondGetA.json()).title, "Original A task");

    // Verify KV entry is stored under ["task", userId, id] and never leaks across users
    const entryA = await kv.get(["task", userA.userId, createdA.id]);
    const entryB = await kv.get(["task", userB.userId, createdB.id]);
    assertEquals(entryA.value !== null, true);
    assertEquals(entryB.value, null);

    const getB = await app.request(`/api/tasks/${createdB.id}`, {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    assertEquals(getB.status, 200);
    assertEquals((await getB.json()).title, "User B own task");

    // 2. PUT invalidates ["task", userA.userId, createdA.id] so fresh DB value is returned
    const putResA = await app.request(`/api/tasks/${createdA.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({ title: "Updated A task", status: "done" }),
    });
    assertEquals(putResA.status, 200);
    assertEquals(
      (await kv.get(["task", userA.userId, createdA.id])).value,
      null,
    );

    const afterPutGetA = await app.request(`/api/tasks/${createdA.id}`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assertEquals(afterPutGetA.status, 200);
    assertEquals((await afterPutGetA.json()).title, "Updated A task");

    // 3. DELETE invalidates ["task", userA.userId, createdA.id] and returns 404 afterward
    const delResA = await app.request(`/api/tasks/${createdA.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assertEquals(delResA.status, 200);
    assertEquals(
      (await kv.get(["task", userA.userId, createdA.id])).value,
      null,
    );

    const afterDelGetA = await app.request(`/api/tasks/${createdA.id}`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assertEquals(afterDelGetA.status, 404);
  } finally {
    kv.close();
    await Deno.remove(tempDbFile).catch(() => {});
    await Deno.remove(tempKvFile).catch(() => {});
    await Deno.remove(`${tempKvFile}-shm`).catch(() => {});
    await Deno.remove(`${tempKvFile}-wal`).catch(() => {});
  }
});
