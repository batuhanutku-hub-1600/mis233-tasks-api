// Batuhan Utku Nalbant, 2022502012
import { pathToFileURL } from "node:url";
import { assert, assertEquals } from "@std/assert";
import { createApp } from "../src/app.ts";
import { createDb, migrate } from "../src/db.ts";

async function makeTempTestApp() {
  const tempFile = await Deno.makeTempFile({ suffix: ".db" });
  const dbInstance = createDb(pathToFileURL(tempFile).href);
  await migrate(dbInstance);
  return {
    app: createApp(dbInstance),
    cleanup: async () => {
      await Deno.remove(tempFile).catch(() => {});
    },
  };
}

Deno.test("GET /api/admin/users returns 401 without token, 403 for user, 200 for admin", async () => {
  const adminEmail = "admin@example.com";
  Deno.env.set("ADMIN_EMAIL", adminEmail);

  const { app, cleanup } = await makeTempTestApp();

  try {
    // 1. Token yok -> 401
    const noTokenRes = await app.request("/api/admin/users");
    assertEquals(noTokenRes.status, 401);

    // Normal kullanıcı kaydı
    const regUserRes = await app.request("/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "member@example.com",
        password: "password123",
      }),
    });
    assertEquals(regUserRes.status, 201);

    const userLoginRes = await app.request("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "member@example.com",
        password: "password123",
      }),
    });
    assertEquals(userLoginRes.status, 200);
    const { token: userToken } = await userLoginRes.json();

    // 2. Normal kullanıcı -> 403
    const forbiddenRes = await app.request("/api/admin/users", {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assertEquals(forbiddenRes.status, 403);

    // Admin kullanıcı kaydı (ADMIN_EMAIL ile eşleşiyor)
    const regAdminRes = await app.request("/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: adminEmail, password: "password123" }),
    });
    assertEquals(regAdminRes.status, 201);

    const adminLoginRes = await app.request("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: adminEmail, password: "password123" }),
    });
    assertEquals(adminLoginRes.status, 200);
    const { token: adminToken } = await adminLoginRes.json();

    // 3. Admin kullanıcı -> 200
    const adminRes = await app.request("/api/admin/users", {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assertEquals(adminRes.status, 200);
    const body = await adminRes.json();
    assert(Array.isArray(body));
    assertEquals(body.length, 2);
  } finally {
    Deno.env.delete("ADMIN_EMAIL");
    await cleanup();
  }
});
