// Batuhan Utku Nalbant, 2022502012
import { assert, assertEquals } from "@std/assert";
import { createApp } from "../src/app.ts";
import { createDb, migrate } from "../src/db.ts";

async function makeTestApp() {
  const dbInstance = createDb(":memory:");
  await migrate(dbInstance);
  return createApp(dbInstance);
}

Deno.test("OpenAPI spec lists all routes with Bearer scheme and 400/401/404 responses", async () => {
  const app = await makeTestApp();
  const res = await app.request("/openapi.json");
  assertEquals(res.status, 200);

  const spec = await res.json();
  assertEquals(spec.openapi, "3.0.0");
  assertEquals(spec.info.title, "Tasks API");
  assert(spec.components?.securitySchemes?.Bearer);

  const expectedPaths = [
    "/health",
    "/auth/register",
    "/auth/login",
    "/api/me/summary",
    "/api/tasks",
    "/api/tasks/{id}",
    "/api/tasks/{id}/restore",
  ];

  for (const path of expectedPaths) {
    assert(spec.paths[path], `Expected path ${path} in /openapi.json`);
    const operations = Object.values(spec.paths[path]) as Array<{
      responses?: Record<string, unknown>;
      security?: Array<Record<string, string[]>>;
    }>;
    for (const op of operations) {
      assert(op.responses?.["400"], `Missing 400 response on ${path}`);
      assert(op.responses?.["401"], `Missing 401 response on ${path}`);
      assert(op.responses?.["404"], `Missing 404 response on ${path}`);
    }
  }

  assert(spec.paths["/api/tasks"].get.security);
  assert(spec.paths["/api/tasks"].post.security);
  assert(spec.paths["/api/me/summary"].get.security);

  const docsRes = await app.request("/docs");
  assertEquals(docsRes.status, 200);
  const html = await docsRes.text();
  assert(html.includes("/openapi.json"));
});
