// Batuhan Utku Nalbant, 2022502012
import { assert, assertEquals } from "@std/assert";
import { createDb, migrate } from "../src/db.ts";
import { tasks, users } from "../src/schema.ts";

async function runQueryAndMeasure(
  client: ReturnType<typeof createDb>["client"],
  iterations: number,
): Promise<number> {
  const start = performance.now();
  for (let i = 0; i < iterations; i++) {
    await client.execute({
      sql: "SELECT * FROM tasks WHERE user_id = ? AND status = ?",
      args: [2, "todo"],
    });
  }
  return performance.now() - start;
}

Deno.test("20,000 tasks index benchmark and EXPLAIN QUERY PLAN", async () => {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const dbInstance = createDb(`file:${file}`);
  await migrate(dbInstance);

  // Drop index before measuring unindexed baseline plan/timing
  await dbInstance.client.execute("DROP INDEX IF EXISTS idx_tasks_user_status");

  // Insert 20 users in one batch
  const userValues = Array.from({ length: 20 }, (_, idx) => ({
    email: `bench_user_${idx + 1}@example.com`,
    passwordHash: "hashed_benchmark_password",
  }));
  const insertedUsers = await dbInstance.db
    .insert(users)
    .values(userValues)
    .returning({ id: users.id });
  assertEquals(insertedUsers.length, 20);

  // Insert 20,000 tasks across the 20 users in batches of 1,000
  const statuses = ["todo", "in-progress", "done"] as const;
  const totalTasks = 20_000;
  const batchSize = 1_000;

  for (let offset = 0; offset < totalTasks; offset += batchSize) {
    const batch = Array.from({ length: batchSize }, (_, i) => {
      const globalIdx = offset + i;
      const user = insertedUsers[globalIdx % insertedUsers.length];
      return {
        userId: user.id,
        title: `Benchmark task ${globalIdx + 1}`,
        status: statuses[globalIdx % statuses.length],
      };
    });
    await dbInstance.db.insert(tasks).values(batch);
  }

  const beforePlanRes = await dbInstance.client.execute({
    sql:
      "EXPLAIN QUERY PLAN SELECT * FROM tasks WHERE user_id = ? AND status = ?",
    args: [2, "todo"],
  });
  const beforePlanText = beforePlanRes.rows
    .map((r) => String(r.detail ?? ""))
    .join(" | ");
  assert(beforePlanText.includes("SCAN tasks"));

  const beforeMs = await runQueryAndMeasure(dbInstance.client, 200);

  await dbInstance.client.execute(
    "CREATE INDEX idx_tasks_user_status ON tasks(user_id, status)",
  );

  const afterPlanRes = await dbInstance.client.execute({
    sql:
      "EXPLAIN QUERY PLAN SELECT * FROM tasks WHERE user_id = ? AND status = ?",
    args: [2, "todo"],
  });
  const afterPlanText = afterPlanRes.rows
    .map((r) => String(r.detail ?? ""))
    .join(" | ");
  assert(
    afterPlanText.includes("SEARCH tasks USING INDEX idx_tasks_user_status"),
  );

  const afterMs = await runQueryAndMeasure(dbInstance.client, 200);

  console.log(
    JSON.stringify({
      beforePlanText,
      beforeMs: Number(beforeMs.toFixed(3)),
      afterPlanText,
      afterMs: Number(afterMs.toFixed(3)),
    }),
  );
});
