// Batuhan Utku Nalbant, 2022502012
// TODO R7: register works (201), a duplicate email is 409, a wrong password is 401,
// a bad body is 400, login returns a token.
import { assert, assertEquals, assertExists } from "@std/assert";
import { freshApp } from "./helpers.ts";
void freshApp;

Deno.test("POST /auth/register creates user (201) and rejects duplicates (409)", async () => {
  const app = await freshApp();

  const res1 = await app.request("/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "ali@example.com", password: "password123" }),
  });
  assertEquals(res1.status, 201);
  const body1 = await res1.json();
  assertExists(body1.id);
  assertEquals(body1.email, "ali@example.com");
  assertEquals("passwordHash" in body1, false);

  const resDup = await app.request("/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "ali@example.com", password: "password123" }),
  });
  assertEquals(resDup.status, 409);
  const dupBody = await resDup.json();
  assertEquals(typeof dupBody.error, "string");
});

Deno.test("POST /auth/register rejects invalid body with 400", async () => {
  const app = await freshApp();

  const res = await app.request("/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "not-an-email", password: "123" }),
  });
  assertEquals(res.status, 400);
  const body = await res.json();
  assertEquals(body.error, "validation failed");
  assert(Array.isArray(body.issues));
});

Deno.test("POST /auth/login rejects wrong password (401) and returns token (200)", async () => {
  const app = await freshApp();

  await app.request("/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "ayse@example.com",
      password: "password123",
    }),
  });

  const badRes = await app.request("/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "ayse@example.com",
      password: "wrongpassword",
    }),
  });
  assertEquals(badRes.status, 401);

  const okRes = await app.request("/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "ayse@example.com",
      password: "password123",
    }),
  });
  assertEquals(okRes.status, 200);
  const loginBody = await okRes.json();
  assertEquals(typeof loginBody.token, "string");
  assert(loginBody.token.length > 0);
});
