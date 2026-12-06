// Batuhan Utku Nalbant, 2022502012
// TODO R7: no token is 401, create and list work, a user cannot read or change
// another user's task, an invalid status is 400, pagination returns the right page.
import { assert, assertEquals, assertExists } from "@std/assert";
import { freshApp } from "./helpers.ts";
void freshApp;

async function registerAndLogin(
  app: ReturnType<typeof freshApp> extends Promise<infer T> ? T : never,
  email: string,
  password = "password123",
): Promise<string> {
  const reg = await app.request("/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assertEquals(reg.status, 201);

  const login = await app.request("/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assertEquals(login.status, 200);
  const { token } = await login.json();
  return token as string;
}

Deno.test("GET /api/tasks without token returns 401", async () => {
  const app = await freshApp();
  const res = await app.request("/api/tasks");
  assertEquals(res.status, 401);
});

Deno.test("POST and GET /api/tasks create and list tasks for owner", async () => {
  const app = await freshApp();
  const token = await registerAndLogin(app, "owner@example.com");

  const createRes = await app.request("/api/tasks", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ title: "Write tests", priority: "high" }),
  });
  assertEquals(createRes.status, 201);
  const created = await createRes.json();
  assertExists(created.id);
  assertEquals(created.title, "Write tests");
  assertEquals(created.status, "todo");
  assertEquals(created.priority, "high");

  const listRes = await app.request("/api/tasks", {
    headers: { authorization: `Bearer ${token}` },
  });
  assertEquals(listRes.status, 200);
  const list = await listRes.json();
  assertEquals(list.length, 2);
  assertEquals(list[0].title, "Welcome!");
  assertEquals(list[1].id, created.id);
});

Deno.test("User cannot read, update, or delete another user's task", async () => {
  const app = await freshApp();
  const tokenA = await registerAndLogin(app, "usera@example.com");
  const tokenB = await registerAndLogin(app, "userb@example.com");

  const createRes = await app.request("/api/tasks", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${tokenA}`,
    },
    body: JSON.stringify({ title: "Private task for A" }),
  });
  assertEquals(createRes.status, 201);
  const taskA = await createRes.json();

  const getOther = await app.request(`/api/tasks/${taskA.id}`, {
    headers: { authorization: `Bearer ${tokenB}` },
  });
  assertEquals(getOther.status, 404);

  const putOther = await app.request(`/api/tasks/${taskA.id}`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${tokenB}`,
    },
    body: JSON.stringify({ status: "done" }),
  });
  assertEquals(putOther.status, 404);

  const delOther = await app.request(`/api/tasks/${taskA.id}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${tokenB}` },
  });
  assertEquals(delOther.status, 404);
});

Deno.test("POST /api/tasks with invalid status returns 400", async () => {
  const app = await freshApp();
  const token = await registerAndLogin(app, "badstatus@example.com");

  const res = await app.request("/api/tasks", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ title: "Task", status: "invalid-status" }),
  });
  assertEquals(res.status, 400);
  const body = await res.json();
  assertEquals(body.error, "validation failed");
  assert(Array.isArray(body.issues));
});

Deno.test("GET /api/tasks pagination returns the requested slice", async () => {
  const app = await freshApp();
  const token = await registerAndLogin(app, "pager@example.com");

  for (let i = 1; i <= 5; i++) {
    const r = await app.request("/api/tasks", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ title: `Task ${i}` }),
    });
    assertEquals(r.status, 201);
  }

  const pageRes = await app.request("/api/tasks?limit=2&offset=2", {
    headers: { authorization: `Bearer ${token}` },
  });
  assertEquals(pageRes.status, 200);
  const page = await pageRes.json();
  assertEquals(page.length, 2);
  assertEquals(page[0].title, "Task 2");
  assertEquals(page[1].title, "Task 3");
});
