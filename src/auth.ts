// Batuhan Utku Nalbant, 2022502012
import type { Context, MiddlewareHandler } from "hono";
import { eq } from "drizzle-orm";
import { jwtVerify, SignJWT } from "jose";
import { loadConfig } from "./config.ts";
import type { Db } from "./db.ts";
import { users } from "./schema.ts";

export type Role = "user" | "admin";

export type AuthEnv = {
  Variables: {
    userId: number;
    role: Role;
    requestId: string;
  };
};

function getJwtSecret(): Uint8Array {
  const { jwtSecret } = loadConfig();
  return new TextEncoder().encode(jwtSecret);
}

/** Hash a password with Web Crypto PBKDF2-HMAC-SHA256. */
export async function hashPassword(password: string): Promise<string> {
  const iterations = 100_000;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    256,
  );
  const saltHex = Array.from(salt)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const hashHex = Array.from(new Uint8Array(derivedBits))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `pbkdf2$${iterations}$${saltHex}$${hashHex}`;
}

/** Verify a password against a stored PBKDF2 hash. */
export async function checkPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  const saltHex = parts[2];
  const expectedHex = parts[3];
  if (!Number.isInteger(iterations) || iterations <= 0) return false;
  if (!saltHex || !expectedHex || saltHex.length % 2 !== 0) return false;

  const salt = new Uint8Array(saltHex.length / 2);
  for (let i = 0; i < salt.length; i++) {
    salt[i] = parseInt(saltHex.slice(i * 2, i * 2 + 2), 16);
  }

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    256,
  );
  const actualHex = Array.from(new Uint8Array(derivedBits))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  if (actualHex.length !== expectedHex.length) return false;
  let diff = 0;
  for (let i = 0; i < actualHex.length; i++) {
    diff |= actualHex.charCodeAt(i) ^ expectedHex.charCodeAt(i);
  }
  return diff === 0;
}

/** Sign a short-lived JWT containing userId and role. */
export async function signToken(
  userId: number,
  role: Role = "user",
): Promise<string> {
  return await new SignJWT({ sub: String(userId), role })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("24h")
    .sign(getJwtSecret());
}

/** Verify a JWT and return userId and role, or null if invalid/expired. */
export async function verifyToken(
  token: string,
): Promise<{ userId: number; role: Role } | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret(), {
      algorithms: ["HS256"],
    });
    const sub = payload.sub;
    if (!sub || !/^\d+$/.test(sub)) return null;
    const userId = Number(sub);
    if (!Number.isSafeInteger(userId) || userId <= 0) return null;
    const role: Role = payload.role === "admin" ? "admin" : "user";
    return { userId, role };
  } catch {
    return null;
  }
}

function unauthorizedResponse(c: Context<AuthEnv>, message = "unauthorized") {
  const requestId = c.get("requestId");
  return c.json(
    requestId !== undefined
      ? { error: message, issues: [], requestId }
      : { error: message, issues: [] },
    401,
  );
}

function forbiddenResponse(c: Context<AuthEnv>, message = "forbidden") {
  const requestId = c.get("requestId");
  return c.json(
    requestId !== undefined
      ? { error: message, issues: [], requestId }
      : { error: message, issues: [] },
    403,
  );
}

/** Middleware requiring a valid Bearer JWT and active user in DB. */
export function requireAuth(dbInstance: Db): MiddlewareHandler<AuthEnv> {
  const { db } = dbInstance;
  return async (c, next) => {
    const authHeader = c.req.header("Authorization");
    if (!authHeader) {
      return unauthorizedResponse(c, "missing authorization header");
    }

    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
    if (!match) {
      return unauthorizedResponse(c, "invalid authorization header format");
    }

    const verified = await verifyToken(match[1]);
    if (!verified) {
      return unauthorizedResponse(c, "invalid or expired token");
    }

    const [user] = await db
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(eq(users.id, verified.userId));

    if (!user) {
      return unauthorizedResponse(c, "user not found");
    }

    const role: Role = user.role === "admin" ? "admin" : "user";
    c.set("userId", user.id);
    c.set("role", role);
    await next();
  };
}

/** Middleware requiring the authenticated user to have a specific role. */
export function requireRole(requiredRole: Role): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    const userId = c.get("userId");
    const currentRole = c.get("role");
    if (!userId) {
      return unauthorizedResponse(c, "unauthorized");
    }
    if (currentRole !== requiredRole) {
      return forbiddenResponse(c, "forbidden");
    }
    await next();
  };
}
