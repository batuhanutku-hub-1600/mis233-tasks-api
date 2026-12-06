// Batuhan Utku Nalbant, 2022502012
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { and, asc, count, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";
import type { Db } from "./db.ts";
import {
  type AuthEnv,
  checkPassword,
  hashPassword,
  requireAuth,
  requireRole,
  type Role,
  signToken,
  verifyToken,
} from "./auth.ts";
import { tasks, users } from "./schema.ts";

const Credentials = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

const STATUSES = ["todo", "in-progress", "done"] as const;
const TaskStatus = z.enum(STATUSES);
const TaskPriority = z.enum(["low", "medium", "high"]);

const LOGIN_MAX_FAILURES = 5;
const LOGIN_WINDOW_MS = 60_000;
const TASK_CACHE_TTL_MS = 60_000;

type LoginAttemptEntry = {
  count: number;
  resetAt: number;
};

const ALLOWED_IMAGE_TYPES: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
};

const UPLOAD_DIR = "uploads";

function extToMimeType(filename: string): string | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  return null;
}

const CreateTaskSchema = z.object({
  title: z.string().trim().min(1),
  status: TaskStatus.optional(),
  priority: TaskPriority.optional(),
});

const UpdateTaskSchema = z.object({
  title: z.string().trim().min(1).optional(),
  status: TaskStatus.optional(),
  priority: TaskPriority.optional(),
});

const ErrorSchema = z.object({
  error: z.string(),
  issues: z.array(z.unknown()),
  requestId: z.string().optional(),
});

const UserCreatedSchema = z.object({
  id: z.number(),
  email: z.string(),
});

const AdminUserSchema = z.object({
  id: z.number(),
  email: z.string(),
  role: z.string(),
});

const LoginResponseSchema = z.object({
  token: z.string(),
});

const SummarySchema = z.object({
  todo: z.number(),
  "in-progress": z.number(),
  done: z.number(),
});

const TaskSchema = z.object({
  id: z.number(),
  userId: z.number(),
  title: z.string(),
  status: TaskStatus,
  priority: TaskPriority,
  attachment: z.string().nullable().optional(),
  createdAt: z.number().nullable().optional(),
  updatedAt: z.number().nullable().optional(),
  deletedAt: z.number().nullable().optional(),
});

type TaskRecord = z.infer<typeof TaskSchema>;

function taskCacheKey(userId: number, taskId: number): Deno.KvKey {
  return ["task", userId, taskId];
}

const TaskIdParamSchema = z.object({
  id: z.string().regex(/^\d+$/, "Invalid task id"),
});

const TasksQuerySchema = z.object({
  limit: z.string().optional(),
  offset: z.string().optional(),
});

function parseTaskId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const num = Number(raw);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

function parseNonNegativeInt(
  raw: string | undefined,
): number | null | undefined {
  if (raw === undefined) return undefined;
  if (!/^\d+$/.test(raw)) return null;
  const num = Number(raw);
  return Number.isSafeInteger(num) && num >= 0 ? num : null;
}

function errorPayload(
  error: string,
  issues: unknown[] = [],
  requestId?: string,
) {
  return requestId !== undefined
    ? { error, issues, requestId }
    : { error, issues };
}

function resolveRoleForEmail(email: string): Role {
  const adminEmail = Deno.env.get("ADMIN_EMAIL")?.trim().toLowerCase();
  if (adminEmail && email.trim().toLowerCase() === adminEmail) {
    return "admin";
  }
  return "user";
}

async function userIdFromToken(
  dbInstance: Db,
  token: string,
): Promise<number | null> {
  if (!token) return null;
  const claims = await verifyToken(token);
  if (!claims) return null;
  const [user] = await dbInstance.db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, claims.userId));
  return user ? user.id : null;
}

/** Naive summary helper: loads tasks first, then runs one query per status. */
export async function getSummaryNaive(dbInstance: Db, userId: number) {
  const { db } = dbInstance;
  await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.userId, userId), isNull(tasks.deletedAt)));

  const summary: Record<(typeof STATUSES)[number], number> = {
    todo: 0,
    "in-progress": 0,
    done: 0,
  };

  for (const st of STATUSES) {
    const rows = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.userId, userId),
          eq(tasks.status, st),
          isNull(tasks.deletedAt),
        ),
      );
    summary[st] = rows.length;
  }

  return summary;
}

/** Efficient summary helper: aggregates counts per status in a single GROUP BY query. */
export async function getSummaryGrouped(dbInstance: Db, userId: number) {
  const { db } = dbInstance;
  const rows = await db
    .select({ status: tasks.status, n: count() })
    .from(tasks)
    .where(and(eq(tasks.userId, userId), isNull(tasks.deletedAt)))
    .groupBy(tasks.status);

  const summary: Record<(typeof STATUSES)[number], number> = {
    todo: 0,
    "in-progress": 0,
    done: 0,
  };

  for (const row of rows) {
    if (
      row.status === "todo" || row.status === "in-progress" ||
      row.status === "done"
    ) {
      summary[row.status] = Number(row.n);
    }
  }

  return summary;
}

/** Deletes done tasks whose updatedAt timestamp is older than `days` days. */
export async function purgeOldDone(
  dbInstance: Db,
  days: number,
): Promise<number> {
  const cutoffSec = Math.floor(Date.now() / 1000) - days * 86_400;
  return await dbInstance.withPooledDb(async (pdb) => {
    const deletedRows = await pdb
      .delete(tasks)
      .where(
        and(
          eq(tasks.status, "done"),
          isNotNull(tasks.updatedAt),
          lt(tasks.updatedAt, cutoffSec),
        ),
      )
      .returning({ id: tasks.id });
    return deletedRows.length;
  });
}

export type AppOptions = {
  failWelcomeTaskInTest?: boolean;
  kv?: Deno.Kv;
};

/** Build the whole application around a database, so tests can give it their own. */
export function createApp(dbInstance: Db, options: AppOptions = {}) {
  const { db, withPooledDb } = dbInstance;
  const kv = options.kv;
  const socketsByUser = new Map<number, Set<WebSocket>>();
  const loginFailures = new Map<string, LoginAttemptEntry>();

  async function readCachedTask(
    userId: number,
    taskId: number,
  ): Promise<TaskRecord | null> {
    if (!kv) return null;
    const hit = await kv.get<TaskRecord>(taskCacheKey(userId, taskId));
    return hit.value ?? null;
  }

  async function writeCachedTask(
    userId: number,
    taskId: number,
    task: TaskRecord,
  ): Promise<void> {
    if (!kv) return;
    await kv.set(taskCacheKey(userId, taskId), task, {
      expireIn: TASK_CACHE_TTL_MS,
    });
  }

  async function invalidateCachedTask(
    userId: number,
    taskId: number,
  ): Promise<void> {
    if (!kv) return;
    await kv.delete(taskCacheKey(userId, taskId));
  }

  function getActiveLimit(key: string, nowMs: number): number | null {
    const entry = loginFailures.get(key);
    if (!entry) return null;
    if (entry.resetAt <= nowMs) {
      loginFailures.delete(key);
      return null;
    }
    if (entry.count >= LOGIN_MAX_FAILURES) {
      return Math.max(1, Math.ceil((entry.resetAt - nowMs) / 1000));
    }
    return null;
  }

  function recordLoginFailure(key: string, nowMs: number) {
    const entry = loginFailures.get(key);
    if (!entry || entry.resetAt <= nowMs) {
      loginFailures.set(key, { count: 1, resetAt: nowMs + LOGIN_WINDOW_MS });
    } else {
      entry.count += 1;
    }
  }

  function clearLoginFailures(key: string) {
    loginFailures.delete(key);
  }

  function broadcastTaskEvent(
    userId: number,
    type: "task.created" | "task.updated" | "task.deleted",
    task: TaskRecord,
  ) {
    const userSockets = socketsByUser.get(userId);
    if (!userSockets || userSockets.size === 0) return;
    const payload = JSON.stringify({ type, task });
    for (const ws of userSockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }

  const app = new OpenAPIHono<AuthEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json(
          errorPayload(
            "validation failed",
            result.error.issues,
            c.get("requestId"),
          ),
          400,
        );
      }
    },
  });

  app.use("*", async (c, next) => {
    const requestId = crypto.randomUUID();
    c.set("requestId", requestId);
    const start = performance.now();
    await next();
    c.header("x-request-id", requestId);
    console.log(
      JSON.stringify({
        requestId,
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        ms: Math.round(performance.now() - start),
      }),
    );
  });

  app.get("/ws", async (c) => {
    const rawToken = c.req.query("token") ?? "";
    const userId = await userIdFromToken(dbInstance, rawToken);
    if (userId === null) {
      return c.text("Unauthorized", 401);
    }

    const { socket, response } = Deno.upgradeWebSocket(c.req.raw);
    socket.onopen = () => {
      let userSockets = socketsByUser.get(userId);
      if (!userSockets) {
        userSockets = new Set<WebSocket>();
        socketsByUser.set(userId, userSockets);
      }
      userSockets.add(socket);
    };

    const cleanup = () => {
      const userSockets = socketsByUser.get(userId);
      if (!userSockets) return;
      userSockets.delete(socket);
      if (userSockets.size === 0) {
        socketsByUser.delete(userId);
      }
    };

    socket.onclose = cleanup;
    socket.onerror = cleanup;
    return response;
  });

  app.openAPIRegistry.registerComponent("securitySchemes", "Bearer", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
  });

  const bearerAuth = [{ Bearer: [] }];

  const healthRoute = createRoute({
    method: "get",
    path: "/health",
    responses: {
      200: {
        description: "Health status",
        content: {
          "application/json": {
            schema: z.object({ ok: z.boolean() }),
          },
        },
      },
      400: {
        description: "Bad request",
        content: { "application/json": { schema: ErrorSchema } },
      },
      401: {
        description: "Unauthorized",
        content: { "application/json": { schema: ErrorSchema } },
      },
      404: {
        description: "Not found",
        content: { "application/json": { schema: ErrorSchema } },
      },
    },
  });

  app.openapi(healthRoute, (c) => c.json({ ok: true }, 200));

  app.get("/healthz", (c) => c.json({ ok: true }, 200));

  app.get("/readyz", async (c) => {
    try {
      await db.run(sql`SELECT 1`);
      return c.json({ ready: true }, 200);
    } catch {
      return c.json({ ready: false }, 503);
    }
  });

  const registerRoute = createRoute({
    method: "post",
    path: "/auth/register",
    request: {
      body: {
        required: true,
        content: {
          "application/json": {
            schema: Credentials,
          },
        },
      },
    },
    responses: {
      201: {
        description: "User registered",
        content: {
          "application/json": {
            schema: UserCreatedSchema,
          },
        },
      },
      400: {
        description: "Validation failed",
        content: { "application/json": { schema: ErrorSchema } },
      },
      401: {
        description: "Unauthorized",
        content: { "application/json": { schema: ErrorSchema } },
      },
      404: {
        description: "Not found",
        content: { "application/json": { schema: ErrorSchema } },
      },
      409: {
        description: "Email already taken",
        content: { "application/json": { schema: ErrorSchema } },
      },
    },
  });

  app.openapi(registerRoute, async (c) => {
    const parsed = Credentials.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json(
        errorPayload(
          "validation failed",
          parsed.error.issues,
          c.get("requestId"),
        ),
        400,
      );
    }

    const { email, password } = parsed.data;
    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));

    if (existing) {
      return c.json(
        errorPayload("email already taken", [], c.get("requestId")),
        409,
      );
    }

    const passwordHash = await hashPassword(password);
    const assignedRole = resolveRoleForEmail(email);
    const shouldFailWelcome = options.failWelcomeTaskInTest === true &&
      c.req.header("x-test-fail-welcome") === "1";

    const created = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({ email, passwordHash, role: assignedRole })
        .returning({ id: users.id, email: users.email });

      if (shouldFailWelcome) {
        throw new Error("simulated welcome task insert failure");
      }

      await tx.insert(tasks).values({
        userId: user.id,
        title: "Welcome!",
      });

      return user;
    });

    return c.json(created, 201);
  });

  const loginRoute = createRoute({
    method: "post",
    path: "/auth/login",
    request: {
      body: {
        required: true,
        content: {
          "application/json": {
            schema: Credentials,
          },
        },
      },
    },
    responses: {
      200: {
        description: "Authenticated JWT token",
        content: {
          "application/json": {
            schema: LoginResponseSchema,
          },
        },
      },
      400: {
        description: "Validation failed",
        content: { "application/json": { schema: ErrorSchema } },
      },
      401: {
        description: "Invalid credentials",
        content: { "application/json": { schema: ErrorSchema } },
      },
      404: {
        description: "Not found",
        content: { "application/json": { schema: ErrorSchema } },
      },
      429: {
        description: "Too many failed login attempts",
        content: { "application/json": { schema: ErrorSchema } },
      },
    },
  });

  app.openapi(loginRoute, async (c) => {
    const parsed = Credentials.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json(
        errorPayload(
          "validation failed",
          parsed.error.issues,
          c.get("requestId"),
        ),
        400,
      );
    }

    const { email, password } = parsed.data;
    const rateKey = email.trim().toLowerCase();
    const nowMs = Date.now();
    const retryAfterSec = getActiveLimit(rateKey, nowMs);

    if (retryAfterSec !== null) {
      c.header("Retry-After", String(retryAfterSec));
      return c.json(
        errorPayload(
          "too many failed login attempts",
          [],
          c.get("requestId"),
        ),
        429,
      );
    }

    const [user] = await db
      .select({
        id: users.id,
        passwordHash: users.passwordHash,
        role: users.role,
      })
      .from(users)
      .where(eq(users.email, email));

    if (!user) {
      recordLoginFailure(rateKey, nowMs);
      return c.json(
        errorPayload("invalid credentials", [], c.get("requestId")),
        401,
      );
    }

    const valid = await checkPassword(password, user.passwordHash);
    if (!valid) {
      recordLoginFailure(rateKey, nowMs);
      return c.json(
        errorPayload("invalid credentials", [], c.get("requestId")),
        401,
      );
    }

    clearLoginFailures(rateKey);
    const role: Role = user.role === "admin" ? "admin" : "user";
    const token = await signToken(user.id, role);
    return c.json({ token }, 200);
  });

  app.use("/api/me/*", requireAuth(dbInstance));
  app.use("/api/tasks", requireAuth(dbInstance));
  app.use("/api/tasks/*", requireAuth(dbInstance));
  app.use("/api/admin/*", requireAuth(dbInstance), requireRole("admin"));

  const listAdminUsersRoute = createRoute({
    method: "get",
    path: "/api/admin/users",
    security: bearerAuth,
    responses: {
      200: {
        description: "List all users (admin only)",
        content: {
          "application/json": {
            schema: z.array(AdminUserSchema),
          },
        },
      },
      400: {
        description: "Bad request",
        content: { "application/json": { schema: ErrorSchema } },
      },
      401: {
        description: "Unauthorized",
        content: { "application/json": { schema: ErrorSchema } },
      },
      403: {
        description: "Forbidden",
        content: { "application/json": { schema: ErrorSchema } },
      },
      404: {
        description: "Not found",
        content: { "application/json": { schema: ErrorSchema } },
      },
    },
  });

  app.openapi(listAdminUsersRoute, async (c) => {
    const rows = await withPooledDb(async (pdb) => {
      return await pdb
        .select({
          id: users.id,
          email: users.email,
          role: users.role,
        })
        .from(users)
        .orderBy(asc(users.id));
    });
    return c.json(rows, 200);
  });

  const summaryRoute = createRoute({
    method: "get",
    path: "/api/me/summary",
    security: bearerAuth,
    responses: {
      200: {
        description: "Task counts per status",
        content: {
          "application/json": {
            schema: SummarySchema,
          },
        },
      },
      400: {
        description: "Bad request",
        content: { "application/json": { schema: ErrorSchema } },
      },
      401: {
        description: "Unauthorized",
        content: { "application/json": { schema: ErrorSchema } },
      },
      404: {
        description: "Not found",
        content: { "application/json": { schema: ErrorSchema } },
      },
    },
  });

  app.openapi(summaryRoute, async (c) => {
    const userId = c.get("userId");
    const summary = await getSummaryGrouped(dbInstance, userId);
    return c.json(summary, 200);
  });

  const listTasksRoute = createRoute({
    method: "get",
    path: "/api/tasks",
    security: bearerAuth,
    request: {
      query: TasksQuerySchema,
    },
    responses: {
      200: {
        description: "List of tasks",
        content: {
          "application/json": {
            schema: z.array(TaskSchema),
          },
        },
      },
      400: {
        description: "Invalid pagination parameters",
        content: { "application/json": { schema: ErrorSchema } },
      },
      401: {
        description: "Unauthorized",
        content: { "application/json": { schema: ErrorSchema } },
      },
      404: {
        description: "Not found",
        content: { "application/json": { schema: ErrorSchema } },
      },
    },
  });

  app.openapi(listTasksRoute, async (c) => {
    const rawLimit = c.req.query("limit");
    const rawOffset = c.req.query("offset");

    const parsedLimit = parseNonNegativeInt(rawLimit);
    const parsedOffset = parseNonNegativeInt(rawOffset);

    if (parsedLimit === null || parsedOffset === null) {
      return c.json(
        errorPayload(
          "invalid pagination parameters",
          [],
          c.get("requestId"),
        ),
        400,
      );
    }

    const userId = c.get("userId");
    const rows = await withPooledDb(async (pdb) => {
      let query = pdb
        .select()
        .from(tasks)
        .where(and(eq(tasks.userId, userId), isNull(tasks.deletedAt)))
        .orderBy(asc(tasks.id))
        .$dynamic();

      if (parsedLimit !== undefined) {
        query = query.limit(parsedLimit);
      }
      if (parsedOffset !== undefined) {
        query = query.offset(parsedOffset);
      }

      return await query;
    });
    return c.json(rows as TaskRecord[], 200);
  });

  const createTaskRoute = createRoute({
    method: "post",
    path: "/api/tasks",
    security: bearerAuth,
    request: {
      body: {
        required: true,
        content: {
          "application/json": {
            schema: CreateTaskSchema,
          },
        },
      },
    },
    responses: {
      201: {
        description: "Created task",
        content: {
          "application/json": {
            schema: TaskSchema,
          },
        },
      },
      400: {
        description: "Validation failed",
        content: { "application/json": { schema: ErrorSchema } },
      },
      401: {
        description: "Unauthorized",
        content: { "application/json": { schema: ErrorSchema } },
      },
      404: {
        description: "Not found",
        content: { "application/json": { schema: ErrorSchema } },
      },
    },
  });

  app.openapi(createTaskRoute, async (c) => {
    const parsed = CreateTaskSchema.safeParse(
      await c.req.json().catch(() => ({})),
    );
    if (!parsed.success) {
      return c.json(
        errorPayload(
          "validation failed",
          parsed.error.issues,
          c.get("requestId"),
        ),
        400,
      );
    }

    const userId = c.get("userId");
    const [created] = await withPooledDb(async (pdb) => {
      return await pdb
        .insert(tasks)
        .values({
          userId,
          title: parsed.data.title,
          ...(parsed.data.status !== undefined
            ? { status: parsed.data.status }
            : {}),
          ...(parsed.data.priority !== undefined
            ? { priority: parsed.data.priority }
            : {}),
        })
        .returning();
    });

    const typedTask = created as TaskRecord;
    broadcastTaskEvent(userId, "task.created", typedTask);
    return c.json(typedTask, 201);
  });

  const getTaskRoute = createRoute({
    method: "get",
    path: "/api/tasks/{id}",
    security: bearerAuth,
    request: {
      params: TaskIdParamSchema,
    },
    responses: {
      200: {
        description: "Single task",
        content: {
          "application/json": {
            schema: TaskSchema,
          },
        },
      },
      400: {
        description: "Invalid task id",
        content: { "application/json": { schema: ErrorSchema } },
      },
      401: {
        description: "Unauthorized",
        content: { "application/json": { schema: ErrorSchema } },
      },
      404: {
        description: "Task not found",
        content: { "application/json": { schema: ErrorSchema } },
      },
    },
  });

  app.openapi(getTaskRoute, async (c) => {
    const taskId = parseTaskId(c.req.param("id"));
    if (taskId === null) {
      return c.json(
        errorPayload("invalid task id", [], c.get("requestId")),
        400,
      );
    }

    const userId = c.get("userId");
    const cached = await readCachedTask(userId, taskId);
    if (cached) {
      return c.json(cached, 200);
    }

    const [task] = await withPooledDb(async (pdb) => {
      return await pdb
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.id, taskId),
            eq(tasks.userId, userId),
            isNull(tasks.deletedAt),
          ),
        );
    });

    if (!task) {
      return c.json(
        errorPayload("task not found", [], c.get("requestId")),
        404,
      );
    }

    const typedTask = task as TaskRecord;
    await writeCachedTask(userId, taskId, typedTask);
    return c.json(typedTask, 200);
  });

  app.post("/api/tasks/:id/attachment", async (c) => {
    const taskId = parseTaskId(c.req.param("id"));
    if (taskId === null) {
      return c.json(
        errorPayload("invalid task id", [], c.get("requestId")),
        400,
      );
    }

    const userId = c.get("userId");
    const [task] = await withPooledDb(async (pdb) => {
      return await pdb
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.id, taskId),
            eq(tasks.userId, userId),
            isNull(tasks.deletedAt),
          ),
        );
    });

    if (!task) {
      return c.json(
        errorPayload("task not found", [], c.get("requestId")),
        404,
      );
    }

    const body = await c.req.parseBody();
    const file = body["file"];
    if (!(file instanceof File)) {
      return c.json({ error: "file required" }, 400);
    }
    if (file.size > 1_000_000) {
      return c.json({ error: "too large" }, 413);
    }
    const ext = ALLOWED_IMAGE_TYPES[file.type];
    if (!ext) {
      return c.json({ error: "type not allowed" }, 415);
    }

    await Deno.mkdir(UPLOAD_DIR, { recursive: true });
    const storedName = `${crypto.randomUUID()}${ext}`;
    const bytes = new Uint8Array(await file.arrayBuffer());
    await Deno.writeFile(`${UPLOAD_DIR}/${storedName}`, bytes);

    const [updated] = await withPooledDb(async (pdb) => {
      return await pdb
        .update(tasks)
        .set({ attachment: storedName })
        .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)))
        .returning();
    });

    await invalidateCachedTask(userId, taskId);
    const typedUpdated = updated as TaskRecord;
    broadcastTaskEvent(userId, "task.updated", typedUpdated);
    return c.json(typedUpdated, 201);
  });

  app.get("/api/tasks/:id/attachment", async (c) => {
    const taskId = parseTaskId(c.req.param("id"));
    if (taskId === null) {
      return c.json(
        errorPayload("invalid task id", [], c.get("requestId")),
        400,
      );
    }

    const userId = c.get("userId");
    const [task] = await withPooledDb(async (pdb) => {
      return await pdb
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.id, taskId),
            eq(tasks.userId, userId),
            isNull(tasks.deletedAt),
          ),
        );
    });

    if (!task || !task.attachment) {
      return c.json(
        errorPayload("attachment not found", [], c.get("requestId")),
        404,
      );
    }

    const safeName = task.attachment.replace(/^.*[\\/]/, "");
    const mimeType = extToMimeType(safeName);
    if (!mimeType) {
      return c.json(
        errorPayload("invalid attachment type", [], c.get("requestId")),
        415,
      );
    }

    const fileBytes = await Deno.readFile(`${UPLOAD_DIR}/${safeName}`);
    return new Response(fileBytes, {
      status: 200,
      headers: {
        "Content-Type": mimeType,
      },
    });
  });

  const updateTaskRoute = createRoute({
    method: "put",
    path: "/api/tasks/{id}",
    security: bearerAuth,
    request: {
      params: TaskIdParamSchema,
      body: {
        required: true,
        content: {
          "application/json": {
            schema: UpdateTaskSchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: "Updated task",
        content: {
          "application/json": {
            schema: TaskSchema,
          },
        },
      },
      400: {
        description: "Invalid input",
        content: { "application/json": { schema: ErrorSchema } },
      },
      401: {
        description: "Unauthorized",
        content: { "application/json": { schema: ErrorSchema } },
      },
      404: {
        description: "Task not found",
        content: { "application/json": { schema: ErrorSchema } },
      },
    },
  });

  app.openapi(updateTaskRoute, async (c) => {
    const taskId = parseTaskId(c.req.param("id"));
    if (taskId === null) {
      return c.json(
        errorPayload("invalid task id", [], c.get("requestId")),
        400,
      );
    }

    const parsed = UpdateTaskSchema.safeParse(
      await c.req.json().catch(() => ({})),
    );
    if (!parsed.success) {
      return c.json(
        errorPayload(
          "validation failed",
          parsed.error.issues,
          c.get("requestId"),
        ),
        400,
      );
    }

    const userId = c.get("userId");
    const updateValues: Partial<typeof tasks.$inferInsert> = {};
    if (parsed.data.title !== undefined) updateValues.title = parsed.data.title;
    if (parsed.data.status !== undefined) {
      updateValues.status = parsed.data.status;
    }
    if (parsed.data.priority !== undefined) {
      updateValues.priority = parsed.data.priority;
    }

    const [updated] = await withPooledDb(async (pdb) => {
      return await pdb
        .update(tasks)
        .set(updateValues)
        .where(
          and(
            eq(tasks.id, taskId),
            eq(tasks.userId, userId),
            isNull(tasks.deletedAt),
          ),
        )
        .returning();
    });

    if (!updated) {
      return c.json(
        errorPayload("task not found", [], c.get("requestId")),
        404,
      );
    }

    await invalidateCachedTask(userId, taskId);
    const typedUpdated = updated as TaskRecord;
    broadcastTaskEvent(userId, "task.updated", typedUpdated);
    return c.json(typedUpdated, 200);
  });

  const restoreTaskRoute = createRoute({
    method: "post",
    path: "/api/tasks/{id}/restore",
    security: bearerAuth,
    request: {
      params: TaskIdParamSchema,
    },
    responses: {
      200: {
        description: "Restored task",
        content: {
          "application/json": {
            schema: TaskSchema,
          },
        },
      },
      400: {
        description: "Invalid task id",
        content: { "application/json": { schema: ErrorSchema } },
      },
      401: {
        description: "Unauthorized",
        content: { "application/json": { schema: ErrorSchema } },
      },
      404: {
        description: "Task not found or not deleted",
        content: { "application/json": { schema: ErrorSchema } },
      },
    },
  });

  app.openapi(restoreTaskRoute, async (c) => {
    const taskId = parseTaskId(c.req.param("id"));
    if (taskId === null) {
      return c.json(
        errorPayload("invalid task id", [], c.get("requestId")),
        400,
      );
    }

    const userId = c.get("userId");
    const [restored] = await withPooledDb(async (pdb) => {
      return await pdb
        .update(tasks)
        .set({ deletedAt: null })
        .where(
          and(
            eq(tasks.id, taskId),
            eq(tasks.userId, userId),
            isNotNull(tasks.deletedAt),
          ),
        )
        .returning();
    });

    if (!restored) {
      return c.json(
        errorPayload("task not found or not deleted", [], c.get("requestId")),
        404,
      );
    }

    await invalidateCachedTask(userId, taskId);
    const typedRestored = restored as TaskRecord;
    broadcastTaskEvent(userId, "task.updated", typedRestored);
    return c.json(typedRestored, 200);
  });

  const deleteTaskRoute = createRoute({
    method: "delete",
    path: "/api/tasks/{id}",
    security: bearerAuth,
    request: {
      params: TaskIdParamSchema,
    },
    responses: {
      200: {
        description: "Deleted task confirmation",
        content: {
          "application/json": {
            schema: z.object({ deleted: z.boolean(), id: z.number() }),
          },
        },
      },
      400: {
        description: "Invalid task id",
        content: { "application/json": { schema: ErrorSchema } },
      },
      401: {
        description: "Unauthorized",
        content: { "application/json": { schema: ErrorSchema } },
      },
      404: {
        description: "Task not found",
        content: { "application/json": { schema: ErrorSchema } },
      },
    },
  });

  app.openapi(deleteTaskRoute, async (c) => {
    const taskId = parseTaskId(c.req.param("id"));
    if (taskId === null) {
      return c.json(
        errorPayload("invalid task id", [], c.get("requestId")),
        400,
      );
    }

    const userId = c.get("userId");
    const nowSec = Math.floor(Date.now() / 1000);
    const [deleted] = await withPooledDb(async (pdb) => {
      return await pdb
        .update(tasks)
        .set({ deletedAt: nowSec })
        .where(
          and(
            eq(tasks.id, taskId),
            eq(tasks.userId, userId),
            isNull(tasks.deletedAt),
          ),
        )
        .returning();
    });

    if (!deleted) {
      return c.json(
        errorPayload("task not found", [], c.get("requestId")),
        404,
      );
    }

    await invalidateCachedTask(userId, taskId);
    broadcastTaskEvent(userId, "task.deleted", deleted as TaskRecord);
    return c.json({ deleted: true, id: deleted.id }, 200);
  });

  app.doc("/openapi.json", {
    openapi: "3.0.0",
    info: { title: "Tasks API", version: "1.0.0" },
  });

  app.get("/docs", (c) => {
    return c.html(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Tasks API Docs</title>
    <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>
      window.ui = SwaggerUIBundle({
        url: "/openapi.json",
        dom_id: "#swagger-ui"
      });
    </script>
  </body>
</html>`);
  });

  app.onError((err, c) => {
    console.error(err);
    return c.json(
      errorPayload("internal server error", [], c.get("requestId")),
      500,
    );
  });

  app.notFound((c) =>
    c.json(errorPayload("not found", [], c.get("requestId")), 404)
  );
  return app;
}
