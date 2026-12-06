// Batuhan Utku Nalbant, 2022502012
import { assertEquals } from "@std/assert";
import { SignJWT } from "jose";
import { signToken } from "../src/auth.ts";
import { createApp } from "../src/app.ts";
import { createDb, migrate } from "../src/db.ts";

async function makeTestApp() {
  const dbInstance = createDb(":memory:");
  await migrate(dbInstance);
  return createApp(dbInstance);
}

Deno.test("JWT auth rejects tampered, expired, and wrong-secret tokens with 401", async () => {
  const app = await makeTestApp();
  const validToken = await signToken(1);

  // 1. Tampered token (change one character in the signature)
  const lastChar = validToken.slice(-1);
  const replacementChar = lastChar === "a" ? "b" : "a";
  const tamperedToken = validToken.slice(0, -1) + replacementChar;

  const tamperedRes = await app.request("/api/tasks", {
    headers: { Authorization: `Bearer ${tamperedToken}` },
  });
  assertEquals(tamperedRes.status, 401);

  // 2. Expired token
  const secretBytes = new TextEncoder().encode(
    Deno.env.get("JWT_SECRET") ?? "dev-secret",
  );
  const expiredToken = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject("1")
    .setExpirationTime("-10s")
    .sign(secretBytes);

  const expiredRes = await app.request("/api/tasks", {
    headers: { Authorization: `Bearer ${expiredToken}` },
  });
  assertEquals(expiredRes.status, 401);

  // 3. Token signed with another secret
  const otherSecret = new TextEncoder().encode("completely-different-secret");
  const wrongSecretToken = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject("1")
    .setExpirationTime("1h")
    .sign(otherSecret);

  const wrongSecretRes = await app.request("/api/tasks", {
    headers: { Authorization: `Bearer ${wrongSecretToken}` },
  });
  assertEquals(wrongSecretRes.status, 401);
});
