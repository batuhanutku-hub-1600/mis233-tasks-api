# Tasks API: Batuhan Utku Nalbant, 2022502012

## Run it

    cp .env.example .env
    deno task dev        # API on http://localhost:8000
    deno task test       # all tests
    deno task check      # type-check

## Try it in a browser (given, not graded)

`ui/` is a small React page that calls your API (log in, add, advance and delete
tasks). Start the API first, then in a second terminal:

    deno task ui:install   # once
    deno task ui:dev       # UI on http://localhost:5173

The UI uses your routes exactly as described in the handout, so it starts to
work as soon as register, login and the task routes do.

## Design decisions (R8)

- **Tables & ownership (`src/schema.ts`, `src/db.ts`):** `users`, `sessions`,
  and `tasks` are defined in Drizzle ORM on top of SQLite (`@libsql/client`).
  Each row in `tasks` stores `userId` (`user_id`), and every `/api/tasks/:id`
  read, update, and delete checks both `tasks.id` and `tasks.userId`, returning
  `404` when a record does not exist or belongs to another user.
- **Authentication & sessions (`src/auth.ts`):** User passwords are hashed with
  `bcryptjs` (`10` rounds) and omitted from register responses.
  `POST /auth/login` verifies the password and stores a random UUID token in
  `sessions` with a one-hour expiry (`60 * 60` seconds). `requireAuth` extracts
  the Bearer token from `Authorization`, validates it against unexpired
  sessions, and sets `userId` on the Hono context.
- **Routes, error contract & pagination (`src/app.ts`):** Request bodies and
  task enums (`todo`, `in-progress`, `done` and `low`, `medium`, `high`) are
  validated with Zod. All failure paths return
  `{ "error": "message", "issues": [...] }`. `GET /api/tasks` supports optional
  `limit` and `offset` query parameters ordered by `tasks.id`.

## API with curl (R8)

```bash
curl -i -s http://localhost:8000/health
# HTTP/1.1 200 OK
# content-type: application/json
# content-length: 11
# date: Sat, 05 Dec 2026 21:14:46 GMT
#
# {"ok":true}

curl -i -s -X POST http://localhost:8000/auth/register \
  -H "content-type: application/json" \
  -d '{"email":"test@example.com","password":"password123"}'
# HTTP/1.1 201 Created
# content-type: application/json
# content-length: 35
# date: Sat, 05 Dec 2026 21:14:46 GMT
#
# {"id":1,"email":"test@example.com"}

curl -i -s -X POST http://localhost:8000/auth/login \
  -H "content-type: application/json" \
  -d '{"email":"test@example.com","password":"password123"}'
# HTTP/1.1 200 OK
# content-type: application/json
# content-length: 48
# date: Sat, 05 Dec 2026 21:14:46 GMT
#
# {"token":"d732c898-1428-4c22-93c6-060dbb6f1b69"}

TOKEN="d732c898-1428-4c22-93c6-060dbb6f1b69"

curl -i -s -X POST http://localhost:8000/api/tasks \
  -H "content-type: application/json" \
  -H "authorization: Bearer $TOKEN" \
  -d '{"title":"Finish API","priority":"high"}'
# HTTP/1.1 201 Created
# content-type: application/json
# content-length: 97
# date: Sat, 05 Dec 2026 21:15:56 GMT
#
# {"id":1,"userId":1,"title":"Finish API","status":"todo","priority":"high","createdAt":1796505356}

curl -i -s http://localhost:8000/api/tasks \
  -H "authorization: Bearer $TOKEN"
# HTTP/1.1 200 OK
# content-type: application/json
# content-length: 99
# date: Sat, 05 Dec 2026 21:15:56 GMT
#
# [{"id":1,"userId":1,"title":"Finish API","status":"todo","priority":"high","createdAt":1796505356}]

curl -i -s "http://localhost:8000/api/tasks/1" \
  -H "authorization: Bearer $TOKEN"
# HTTP/1.1 200 OK
# content-type: application/json
# content-length: 97
# date: Sat, 05 Dec 2026 21:15:56 GMT
#
# {"id":1,"userId":1,"title":"Finish API","status":"todo","priority":"high","createdAt":1796505356}

curl -i -s -X PUT http://localhost:8000/api/tasks/1 \
  -H "content-type: application/json" \
  -H "authorization: Bearer $TOKEN" \
  -d '{"status":"done"}'
# HTTP/1.1 200 OK
# content-type: application/json
# content-length: 97
# date: Sat, 05 Dec 2026 21:15:56 GMT
#
# {"id":1,"userId":1,"title":"Finish API","status":"done","priority":"high","createdAt":1796505356}

curl -i -s -X DELETE http://localhost:8000/api/tasks/1 \
  -H "authorization: Bearer $TOKEN"
# HTTP/1.1 200 OK
# content-type: application/json
# content-length: 23
# date: Sat, 05 Dec 2026 21:15:56 GMT
#
# {"deleted":true,"id":1}

## My own log (R8)

1. **Missing trailing newline in `deno fmt --check`:** After adding the `tasks` table in `src/db.ts`, `deno fmt --check` failed with `error: Found 2 not formatted files in 17 files` (`\ No newline at end of file` on `src/db.ts` and `src/schema.ts`). Running `deno fmt src/schema.ts src/db.ts` resolved it.
2. **Hono context variable typing for `userId`:** Calling `c.set("userId", id)` in `requireAuth` required passing `AuthEnv` (`{ Variables: { userId: number } }`) to `new Hono<AuthEnv>()` so `c.get("userId")` type-checked cleanly under `deno task check`.
3. **Standardizing error payloads across middleware and routes:** Making sure every failure returns `{ "error": "message", "issues": [...] }` required updating `401` responses in `requireAuth` as well as `400`, `404`, `409`, `404` (`notFound`), and `500` (`onError`) in `src/app.ts`.
4. **Pagination test failing before `limit` and `offset` were wired up:** The first run of `GET /api/tasks pagination returns the requested slice` failed with `AssertionError: Values are not equal.` (`-   5` / `+   2`) because `GET /api/tasks` returned all 5 rows until `limit` and `offset` query handling was added.
5. **Running `deno task dev` and `curl` in separate terminals:** Keeping the server running in one terminal while running `curl` in a second terminal made it straightforward to capture live responses and timestamps without stopping the server between requests.

## Bonuses claimed

## Bonuses claimed

Bonus 1: Migrations with Drizzle Kit

After generating the initial migration (`drizzle/0000_zippy_jane_foster.sql`) for `users`, `sessions`, and `tasks`, I added a nullable `dueDate` (`due_date` integer) column to `tasks` in `src/schema.ts` and ran `deno task db:generate`. Drizzle Kit diffed the schema snapshot and generated `drizzle/0001_white_nebula.sql` containing `ALTER TABLE \`tasks\` ADD \`due_date\` integer;`, which `migrate()` applies automatically from `./drizzle` at startup and in tests.
```

Bonus 2: Soft delete, restore and a transaction

Added a nullable `deletedAt` (`deleted_at`) column to `tasks` (with Drizzle
migration `drizzle/0002_fair_longshot.sql`). `DELETE /api/tasks/:id` now sets
`deletedAt` to the current Unix timestamp instead of deleting the row,
list/get/update queries filter with `isNull(tasks.deletedAt)`, and
`POST /api/tasks/:id/restore` clears `deletedAt` (returning `404` when the task
is missing or not deleted). Registration wraps user creation and the initial
`"Welcome!"` task insert in `db.transaction(async (tx) => { ... })` using `tx`,
and `tests/bonus2_test.ts` verifies soft-delete hiding, restore, and rollback
leaving zero users when the welcome task insert throws.

Bonus 3: Joins and the N+1 problem

Added `GET /api/me/summary` (protected by `requireAuth`) and enabled
`logger: true` on the Drizzle client at startup (`src/main.ts`).

- **Naive query count (4 queries per summary):** `getSummaryNaive` first loads
  the user's active tasks (`1` query) and then executes a separate query for
  each status (`3` queries for `"todo"`, `"in-progress"`, and `"done"`),
  producing **4 SQL queries** total:
  ````sql
  select "id", "user_id", "title", "status", "priority", "due_date", "deleted_at", "created_at" from "tasks" where ("tasks"."user_id" = ? and "tasks"."deleted_at" is null)
  select "id" from "tasks" where ("tasks"."user_id" = ? and "tasks"."status" = ? and "tasks"."deleted_at" is null) -- params: [userId, 'todo']
  select "id" from "tasks" where ("tasks"."user_id" = ? and "tasks"."status" = ? and "tasks"."deleted_at" is null) -- params: [userId, 'in-progress']
  select "id" from "tasks" where ("tasks"."user_id" = ? and "tasks"."status" = ? and "tasks"."deleted_at" is null) -- params: [userId, 'done']
  - **Grouped query count (1 query per summary):** `GET /api/me/summary` uses `getSummaryGrouped` with `GROUP BY` and `count()`, producing **1 SQL query** total:
  ```sql

  select "status", count(*) from "tasks" where ("tasks"."user_id" = ? and "tasks"."deleted_at" is null) group by "tasks"."status" -- params: [userId]
  ````

Why the first grows and the second does not: In the naive approach, loading all
task rows transfers more data as task count grows (O(N) rows scanned/sent), and
adding more distinct statuses or running per-item/per-group queries multiplies
round-trips (1 + K queries). The GROUP BY query aggregates counts directly
inside SQLite and returns only the small status summary rows in a single
round-trip regardless of how many tasks the user has.

Bonus 4: Indexes and EXPLAIN

Added composite index `idx_tasks_user_status` on `(user_id, status)` in
`src/schema.ts` and generated migration `drizzle/0003_normal_lord_hawal.sql`,
benchmarking 20,000 tasks across 20 users with
`EXPLAIN QUERY PLAN SELECT * FROM tasks WHERE user_id = ? AND status = ?` over
200 runs.

- **Before index (`SCAN tasks`):** `433.788 ms`
- **After index
  (`SEARCH tasks USING INDEX idx_tasks_user_status (user_id=? AND status=?)`):**
  `365.559 ms`
- **Index cost:** An index uses extra storage space and adds write overhead on
  `INSERT`, `UPDATE`, and `DELETE` operations because the index structure must
  be kept in sync with the table.

Bonus 5: Seed data

Added `scripts/seed.ts` (opening `DATABASE_URL` or `file:./tasks.db` and running
migrations) and the `"seed": "deno run -A scripts/seed.ts"` task in `deno.json`.
It refuses to run when `APP_ENV=production`, inserts two demo users
(`alice@example.com` and `bob@example.com`) with `.onConflictDoNothing()`, and
skips task creation when a user already has tasks (inserting 10 tasks per user,
20 total, on a fresh database).

To log in as a demo user (`alice@example.com` or `bob@example.com`, password
`password123`) after running `deno task seed`, send `POST /auth/login` with the
JSON credentials and use the returned `token` as a `Bearer <token>` header on
`/api/tasks` and `/api/me/summary`.

Bonus 6: A connection pool (Postgres or SQLite)

Implemented **Option B** (a custom generic `Pool<T>` class in `src/pool.ts`
backed by multiple libSQL clients on the same SQLite database in `src/db.ts`,
with `PRAGMA journal_mode=WAL` and `PRAGMA busy_timeout=5000`, wired into
`/api/tasks` routes in `src/app.ts` and verified in `tests/bonus6_test.ts`).

- **Chosen pool size and why:** Defaulted `poolSize` to `5` in `createDb` (and
  tested with `3` in `tests/bonus6_test.ts`) to bound open handles and
  concurrent access on a local SQLite file in WAL mode without excessive file
  descriptors or lock contention.
- **What happens when all connections are busy:** Calling `acquire()` when
  `#idle` is empty pushes a promise resolver onto `#waiting` so the request
  waits until a connection is released and handed directly to the next waiter,
  while `pool.use(fn)` always releases the item inside a `finally` block even on
  errors.
- **Why SQLite gains little from a pool compared with Postgres:** Unlike
  Postgres—where each client connection involves a server process,
  network/socket round-trips, authentication, and backend memory overhead—SQLite
  runs in-process against a local file with low connection setup cost and a
  single writer lock even under WAL mode, so pooling primarily caps concurrency
  and reuses client instances rather than eliminating server connection
  overhead.

Bonus 7: JWT instead of sessions

Replaced database-backed session lookups with signed HS256 JWTs (`jose`) in
`src/auth.ts` (`signToken` and `verifyToken` with 1-hour expiry and `sub` set to
`userId`), updated `/auth/login` in `src/app.ts` to return the signed token,
guarded production startup against the default `JWT_SECRET`, and added tests in
`tests/bonus7_test.ts`.

- **What JWT saves:** Every authenticated request verifies the token signature
  and `sub` claim in memory without querying a sessions table on each request,
  and any server instance sharing `JWT_SECRET` can verify tokens without shared
  session state across servers.
- **What JWT costs:** Because tokens are stateless until expiry (1 hour here),
  an issued token cannot be revoked immediately before expiration simply by
  deleting a database row—unlike a session table, where removing or invalidating
  a session record takes effect right away.

Bonus 8: OpenAPI and a docs page

Converted the Hono application in `src/app.ts` to `OpenAPIHono`
(`@hono/zod-openapi`), defined every route (`GET /health`,
`POST /auth/register`, `POST /auth/login`, `GET /api/me/summary`,
`GET /api/tasks`, `POST /api/tasks`, `GET /api/tasks/{id}`,
`PUT /api/tasks/{id}`, `POST /api/tasks/{id}/restore`, `DELETE /api/tasks/{id}`)
with `createRoute` and `app.openapi(...)` using the existing Zod schemas,
registered the `Bearer` HTTP JWT security scheme on protected routes, documented
`400`, `401`, and `404` responses across routes, served `/openapi.json` via
`app.doc(...)`, and added a Swagger UI docs page at `/docs` that loads
`/openapi.json` so you can log in and call protected endpoints with the
Authorize button.

Bonus 9: Roles (RBAC) Added a `role` column (`user` by default, or `admin`) to
`users` via migration, included the `role` claim in signed JWTs, and exposed
`role` on the request context alongside `userId`. When a user registers or logs
in with an email matching `ADMIN_EMAIL`, they receive the `admin` role
(otherwise `user`), and `/api/admin/users` is guarded by `requireAuth` followed
by `requireRole("admin")`. The difference between `401` and `403` is
authentication versus authorization: `401` (`unauthorized` / `unauthenticated`)
means the request lacks a valid identity (no token, invalid/expired token, or
missing auth context), whereas `403` (`forbidden`) means the user is
authenticated with a valid token, but their role is not permitted to access the
admin route. Tested all three cases for `GET /api/admin/users`: no token
(`401`), normal `user` role (`403`), and `admin` role (`200`).

Bonus 10: Logging and request IDs Added request middleware generating a
requestId (crypto.randomUUID()), setting it on the Hono context, returning it in
the x-request-id response header, including it in error payloads, and logging a
single structured JSON line per request (requestId,method, path, status, ms).

Sample JSON log lines:
{"requestId":"80e04f3b-ae44-4af2-a22d-1ed2606edfad","method":"POST","path":"/auth/register","status":201,"ms":32}
{"requestId":"e0e8d8fc-4cbd-4e5d-b933-6479cdbddbe1","method":"POST","path":"/auth/register","status":500,"ms":28}

How secret leakage (passwords and tokens) was checked: The logging middleware
only serializes `{ requestId, method, path, status, ms }` and never reads or
logs request bodies or `Authorization` headers. In `tests/bonus10_test.ts`,
`console.log` is intercepted across register, login, `404`, and `500` requests,
each captured line is parsed with `JSON.parse`, and assertions verify that
neither the plaintext password nor the returned JWT token (nor
`password`/`authorization` substrings) appears in any log output.

Bonus 11: Health, readiness and configuration Added `GET /healthz` returning
`200` with `{ ok: true }` and `GET /readyz` running `SELECT 1` against the
database (`200` with `{ ready: true }` when healthy, `503` with
`{ ready: false }` when the database check fails). Created `src/config.ts` to
parse and validate `PORT`, `DATABASE_URL`, `JWT_SECRET`, and `APP_ENV` once with
Zod, failing fast with a clear message on invalid values and refusing
`dev-secret` (or default/missing production secrets) when `APP_ENV=production`.
Added `.env.production` and `.env.test` alongside `start:prod` and `start:test`
tasks in `deno.json` using `--env-file`.

Handed-in tests (`tests/bonus11_test.ts`):

- `GET /healthz` returns `200` and `{ ok: true }`.
- `GET /readyz` returns `200` and `{ ready: true }` when the database is
  reachable, and `503` and `{ ready: false }` when `SELECT 1` fails.
- `loadConfig` and startup reject invalid configuration values and refuse
  `dev-secret` in `production` (`APP_ENV=production`).

Bonus 12: File upload Added a nullable `attachment` column to `tasks` in
`src/schema.ts` and generated the SQLite migration
(`drizzle/0005_aromatic_luckman.sql`). Added `POST /api/tasks/:id/attachment`
reading `c.req.parseBody()` and validating that `file` is a `File` (`400`
otherwise), at most `1,000,000` bytes (`413` if larger), and `image/png` or
`image/jpeg` (`415` if disallowed). Saved uploaded files with `Deno.writeFile`
under a `crypto.randomUUID()` name with extension (never the user's filename)
inside `uploads/`, which is ignored in `.gitignore`. Added
`GET /api/tasks/:id/attachment` returning the file bytes and matching
`Content-Type` only to the task owner.

Handed-in tests (`tests/bonus12_test.ts`):

- Rejects non-file / missing `file` with `400`.
- Rejects files over `1,000,000` bytes with `413`.
- Rejects disallowed MIME types with `415`.
- Uploads a PNG via `FormData` and
  `new File([...], "a.png", { type: "image/png" })`, stores it under a generated
  UUID name, and allows the owner to download the exact bytes with
  `Content-Type: image/png` while blocking other users.

Bonus 13: WebSocket live updates

Added `GET /ws?token=...` in `src/app.ts` to verify the query JWT token
(`verifyToken` and user check) before calling `Deno.upgradeWebSocket`, returning
`401` on missing or invalid tokens. Tracked active connections in
`Map<number, Set<WebSocket>>` keyed by `userId`, adding sockets on
`socket.onopen` and removing them on `socket.onclose`/`onerror`. Broadcasted
`{ type, task }` JSON payloads (`task.created`, `task.updated`, `task.deleted`)
after task creation, update, restore, attachment upload, and deletion strictly
to the owning user's open sockets.

Handed-in test (`tests/bonus13_test.ts`):

- Verifies that `GET /ws` without a token or with an invalid token returns `401`
  before upgrading.

Observed two-tab / two-client behavior:

- Opening two WebSocket connections (`tab1` and `tab2`) for the same
  authenticated user over `ws://127.0.0.1:8014/ws?token=...` succeeded with HTTP
  `101` upgrades.
- Sending `POST /api/tasks`, `PUT /api/tasks/:id`, and `DELETE /api/tasks/:id`
  delivered `task.created`, `task.updated`, and `task.deleted` JSON messages
  (`{ type, task }`) immediately to both `tab1` and `tab2` while scoping
  delivery only to that user's sockets.

Bonus 14: A background job with Deno.cron

Added `purgeOldDone(dbInstance, days)` in `src/app.ts` to delete tasks with
`status = "done"` and `updatedAt` older than `days` days
(`cutoffSec = nowSec - days * 86_400`), returning the count of removed rows.
Running `purgeOldDone` a second time finds no matching rows and returns `0`,
making it idempotent. Added `--unstable-cron` to `dev` and `start` tasks in
`deno.json` and registered `Deno.cron("purge", "0 3 * * *", ...)` in
`src/main.ts`, logging `{"job":"purge","removed":<count>}` on each run.

Handed-in unit test (`tests/bonus14_test.ts`):

- Inserts a `done` task older than 30 days, a `done` task newer than 30 days,
  and an old `todo` task.
- Verifies the first `purgeOldDone(dbInstance, 30)` call removes only the old
  `done` task (`1`) and keeps the remaining two tasks.
- Verifies a second `purgeOldDone(dbInstance, 30)` call removes `0` rows
  (idempotent).

Cron run observation (`"* * * * *"`):

````json
{"job":"purge","removed":0}

Bonus 15: Rate limit on login

Added a per-email in-memory `Map<string, { count: number; resetAt: number }>` rate limiter (`60_000` ms window, `5` allowed failures) in `createApp` (`src/app.ts`) for `POST /auth/login`. Before checking the password or looking up credentials, if the window is still open (`resetAt > now`) and `count >= 5`, the endpoint returns HTTP `429` with a `Retry-After` header indicating remaining seconds. Expired windows reset from `0`, failed logins increment the counter, and a successful login clears the counter for that email.

Handed-in test (`tests/bonus15_test.ts`):
- Registers a user, sends 5 failed login attempts with a wrong password (`401`), and verifies that the 6th attempt returns `429` with a positive `Retry-After` header even when supplied with the valid password.

What this rate limiter does not protect against:
- Multiple server instances or replicas: because the counter `Map` lives in process memory, attackers can distribute attempts across different replicas unless state is moved to a shared store (such as Redis or Deno KV).
- Many distinct email addresses (credential stuffing / password spraying): because limits are keyed per normalized email rather than per client IP, IP/ASN, or global request rate, spreading a few guesses per email across thousands of addresses stays under the per-email threshold.

Bonus 16: A cache with Deno KV

Opened Deno KV once via `const kv = await Deno.openKv()` in `src/main.ts` (`createApp(dbInstance, { kv })`) and added `--unstable-kv` to the tasks in `deno.json`. On `GET /api/tasks/:id`, the handler checks `kv.get(["task", userId, taskId])` first: on a cache hit it returns the cached task directly, and on a cache miss it loads from the database, stores the record under `["task", userId, taskId]` with `{ expireIn: 60_000 }`, and returns it. Updating (`PUT /api/tasks/:id`), restoring (`POST /api/tasks/:id/restore`), attaching a file (`POST /api/tasks/:id/attachment`), or deleting (`DELETE /api/tasks/:id`) calls `kv.delete(["task", userId, taskId])` so stale data is not served.

Handed-in tests (`tests/bonus16_test.ts`):
- Cache hit and DB bypass check: verifies that a second `GET /api/tasks/:id` serves the cached task even after mutating the underlying database row directly, avoiding a stale read.
- Cache invalidation on update and delete: verifies that `PUT /api/tasks/:id` and `DELETE /api/tasks/:id` remove `["task", userId, taskId]` from KV so subsequent reads return the updated value or `404` after deletion.
- User scoping in key: verifies that cache entries are keyed by `["task", userId, id]` so tasks for one user are isolated from another user's reads and cache state.

Bonus 17: Docker

Added `Dockerfile` and `.dockerignore` (excluding `ui`, `tests`, `*.db`, and `.env`), built `tasks-api` on `denoland/deno:2.6.3`, persisted the LibSQL database (`file:/data/tasks.db`) on the `tasksdata` Docker volume, and ran the container as the non-root `deno` user after creating `/data` with `chown deno:deno /data`. Also added `COPY drizzle ./drizzle` so Drizzle migrations are available inside the image and passed `--unstable-cron` and `--unstable-kv` to match `src/main.ts`.

Image size and optimization:
- `docker images tasks-api` reported `372MB` disk usage (`91MB` content size) for `tasks-api:latest`.
- Dependencies (`deno.json` and `deno.lock*`) are copied and cached before copying source files, and we could shrink the image further by using a smaller/slim runtime base image or multi-stage build and pruning unneeded build artifacts.

Non-root user and Deno permission flags:
- Runs as `USER deno` rather than `root` so a process compromise inside the container does not grant root privileges on `/data` or the container filesystem.
- `--allow-net`: binds the HTTP server on port `8000` and reaches external endpoints when needed.
- `--allow-env`: reads `DATABASE_URL`, `PORT`, `JWT_SECRET`, and runtime environment variables.
- `--allow-read`: reads application source files, Drizzle migration files, and database/KV files.
- `--allow-write`: writes SQLite/LibSQL database files, WAL/journal files, uploaded attachments, and Deno KV state under `/data`.
- `--allow-ffi`: loads native foreign-function libraries required by `@libsql/client` / `libsql`.
- `--allow-sys`: accesses system/OS metadata required by Deno runtime APIs and dependencies.

Commands run and curl output:

```bash
docker build -t tasks-api . && docker volume create tasksdata && docker run -d --name tasks-api-ctr --rm -p 8000:8000 -v tasksdata:/data tasks-api && sleep 2

curl -s -i -X POST http://localhost:8000/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"persist17@example.com","password":"Password123!"}'

docker stop tasks-api-ctr
docker run -d --name tasks-api-ctr --rm -p 8000:8000 -v tasksdata:/data tasks-api && sleep 2

curl -s -i -X POST http://localhost:8000/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"persist17@example.com","password":"Password123!"}'
````

```text
HTTP/1.1 201 Created
content-type: application/json
x-request-id: 2bab1d5e-e8ba-45b2-95e3-fadfda862a8a
vary: Accept-Encoding
transfer-encoding: chunked
date: Sun, 06 Dec 2026 00:21:56 GMT

{"id":1,"email":"persist17@example.com"}

HTTP/1.1 409 Conflict
content-type: application/json
x-request-id: a4bdf0f5-f894-488b-93d0-9e141b099f5a
vary: Accept-Encoding
transfer-encoding: chunked
date: Sun, 06 Dec 2026 00:21:59 GMT

{"error":"email already taken","issues":[],"requestId":"a4bdf0f5-f894-488b-93d0-9e141b099f5a"}
```

Bonus 18: Continuous integration

Added `.github/workflows/ci.yml` configured to run on `push` and `pull_request`
events using `actions/checkout@v4` and `denoland/setup-deno@v2`
(`deno-version: v2.x`), executing `deno fmt --check`, `deno lint`,
`deno task check`, and `deno task test`.

CI runs and log:

- Green run:
  https://github.com/batuhanutku-hub-1600/mis233-tasks-api/actions/runs/47588349432
- Red run:
  https://github.com/batuhanutku-hub-1600/mis233-tasks-api/actions/runs/47588610819
- Log: Pushed `.github/workflows/ci.yml` on `main` and verified a passing GitHub
  Actions workflow run (`deno fmt --check`, `deno lint`, `deno task check`, and
  `deno task test`), created branch `test/ci-red-check` with an intentional
  status assertion failure in `tests/health_test.ts` to capture a failing
  workflow run, then restored the passing test and pushed the fix.

Bonus 19: Deploy

Public URL: https://mis233-tasks-api-9lvi.onrender.com

Steps and implementation:

- Updated `src/config.ts`, `src/db.ts`, and `src/main.ts` so the libSQL client
  accepts a remote `url` and `authToken` (`TURSO_AUTH_TOKEN`) from environment
  variables without relying on ephemeral local disk files.
- Created a Turso database
  (`libsql://mis233-tasks-batuhanutku-hub-1600.aws-eu-central-1.turso.io`) with
  a read-write token, and configured production environment variables
  (`APP_ENV=production`, `PORT=8000`, `DATABASE_URL`, `TURSO_AUTH_TOKEN`,
  `JWT_SECRET`) outside Git.
- What went wrong and how it was solved: Attempting Deno Deploy signups showed
  that new signups and creating a new organization are closed because Deno
  Deploy is winding down toward shutdown in April 2027. To get a live public URL
  without blocking on Deno Deploy organization creation, the API was deployed
  using the repository `Dockerfile` on Render
  (`https://mis233-tasks-api-9lvi.onrender.com`) connected to the hosted Turso
  libSQL database.

curl commands and outputs: Command 1 (`/health`):

```sh
curl -i [https://mis233-tasks-api-9lvi.onrender.com/health](https://mis233-tasks-api-9lvi.onrender.com/health)
```

Output:

```http
HTTP/2 200 
date: Sun, 06 Dec 2026 00:56:11 GMT
content-type: application/json
rndr-id: 67098a0b-c5a3-4650
server: cloudflare
vary: Accept-Encoding
x-render-origin-server: Render
x-request-id: 803fc19d-7a40-43d8-94ce-59d8a779deff
cf-cache-status: DYNAMIC
cf-ray: a65754505854b667-IST
alt-svc: h3=":443"; ma=86400

{"ok":true}
```

Command 2 (`POST /auth/register`):

```sh
curl -i -X POST [https://mis233-tasks-api-9lvi.onrender.com/auth/register](https://mis233-tasks-api-9lvi.onrender.com/auth/register) \
  -H "Content-Type: application/json" \
  -d '{"email":"deploytest@example.com","password":"Password123!"}'
```

Output:

```http
HTTP/2 201 
date: Sun, 06 Dec 2026 00:56:13 GMT
content-type: application/json
cf-cache-status: DYNAMIC
rndr-id: e74345fb-ae6a-4ecd
server: cloudflare
vary: Accept-Encoding
x-render-origin-server: Render
x-request-id: b2436f48-31c8-41b5-ad75-11f5102b4ad6
cf-cache-status: DYNAMIC
cf-ray: a6575452a99ab66d-IST
alt-svc: h3=":443"; ma=86400

{"id":1,"email":"deploytest@example.com"}
```

Command 3 (`POST /auth/login`):

```sh
curl -i -X POST [https://mis233-tasks-api-9lvi.onrender.com/auth/login](https://mis233-tasks-api-9lvi.onrender.com/auth/login) \
  -H "Content-Type: application/json" \
  -d '{"email":"deploytest@example.com","password":"Password123!"}'
```

Output:

```http
HTTP/2 200 
date: Sun, 06 Dec 2026 00:56:14 GMT
content-type: application/json
cf-cache-status: DYNAMIC
rndr-id: cf61ded4-a6e0-4374
server: cloudflare
vary: Accept-Encoding
x-render-origin-server: Render
x-request-id: c0cda608-b159-4697-97de-3f6f6fab0d80
cf-cache-status: DYNAMIC
cf-ray: a657545e1ddfb632-IST
alt-svc: h3=":443"; ma=86400

{"token":"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIiwicm9sZSI6InVzZXIiLCJpYXQiOjE3OTY1MTg1NzQsImV4cCI6MTc5NjYwNDk3NH0.WOmC-3-h0PlMrs915lOSjqCw3pcbAh_gfGaTfqQvGuA"}
```

Bonus 20: Git repository

Repository URL: https://github.com/batuhanutku-hub-1600/mis233-tasks-api

Verification and history:

- `.gitignore` excludes `.env`, `*.db` (and `*.db-journal`), `node_modules`, and
  `uploads/`, verified with `git check-ignore -v`.
- Fresh clone verification
  (`git clone https://github.com/batuhanutku-hub-1600/mis233-tasks-api.git`
  followed by `deno task test`) runs with Deno alone and passes all 26 tests
  (`ok | 26 passed | 0 failed`).
- Commit history is recorded across incremental commits with descriptive
  messages (including `28bc98d`, `8823d57`, `bad70c8`, and `070d7c4`).
- Instructor access is provided on the GitHub repository as announced in Moodle.
