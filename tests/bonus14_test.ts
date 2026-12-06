// Batuhan Utku Nalbant, 2022502012
import { pathToFileURL } from "node:url";
import { assertEquals } from "@std/assert";
import { eq } from "drizzle-orm";
import { purgeOldDone } from "../src/app.ts";
import { createDb, migrate } from "../src/db.ts";
import { tasks, users } from "../src/schema.ts";

Deno.test("Bonus 14: purgeOldDone removes only done tasks older than N days and is idempotent", async () => {
  const tempFile = await Deno.makeTempFile({ suffix: ".db" });
  const dbInstance = createDb(pathToFileURL(tempFile).href);
  await migrate(dbInstance);

  try {
    const [user] = await dbInstance.db
      .insert(users)
      .values({
        email: "purge14@example.com",
        passwordHash: "hashed-password",
        role: "user",
      })
      .returning({ id: users.id });

    const nowSec = Math.floor(Date.now() / 1000);
    const oldSec = nowSec - 40 * 86_400; // 40 days ago
    const recentSec = nowSec - 5 * 86_400; // 5 days ago

    const [oldDone, recentDone, oldTodo] = await dbInstance.db
      .insert(tasks)
      .values([
        {
          userId: user.id,
          title: "Old done task",
          status: "done",
          updatedAt: oldSec,
        },
        {
          userId: user.id,
          title: "Recent done task",
          status: "done",
          updatedAt: recentSec,
        },
        {
          userId: user.id,
          title: "Old todo task",
          status: "todo",
          updatedAt: oldSec,
        },
      ])
      .returning();

    const removedFirst = await purgeOldDone(dbInstance, 30);
    assertEquals(removedFirst, 1);

    const remaining = await dbInstance.db
      .select()
      .from(tasks)
      .where(eq(tasks.userId, user.id));
    assertEquals(remaining.length, 2);
    assertEquals(
      remaining.some((t) => t.id === oldDone.id),
      false,
    );
    assertEquals(
      remaining.some((t) => t.id === recentDone.id),
      true,
    );
    assertEquals(
      remaining.some((t) => t.id === oldTodo.id),
      true,
    );

    const removedSecond = await purgeOldDone(dbInstance, 30);
    assertEquals(removedSecond, 0);
  } finally {
    await Deno.remove(tempFile).catch(() => {});
  }
});
