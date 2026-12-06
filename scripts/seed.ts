// Batuhan Utku Nalbant, 2022502012
import { eq } from "drizzle-orm";
import { hashPassword } from "../src/auth.ts";
import { createDb, migrate } from "../src/db.ts";
import { tasks, users } from "../src/schema.ts";

if (Deno.env.get("APP_ENV") === "production") {
  console.error("Refusing to run seed script when APP_ENV is 'production'.");
  Deno.exit(1);
}

const DEMO_USERS = [
  { email: "alice@example.com", password: "password123" },
  { email: "bob@example.com", password: "password123" },
] as const;

const STATUSES = ["todo", "in-progress", "done"] as const;
const PRIORITIES = ["low", "medium", "high"] as const;

const dbUrl = Deno.env.get("DATABASE_URL") ?? "file:./tasks.db";
const dbInstance = createDb(dbUrl);
await migrate(dbInstance, { migrationsFolder: "./drizzle" });

for (const demo of DEMO_USERS) {
  const passwordHash = await hashPassword(demo.password);
  await dbInstance.db
    .insert(users)
    .values({ email: demo.email, passwordHash })
    .onConflictDoNothing();
}

let insertedTaskCount = 0;

for (const demo of DEMO_USERS) {
  const [userRow] = await dbInstance.db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(eq(users.email, demo.email));

  if (!userRow) continue;

  const existingTasks = await dbInstance.db
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.userId, userRow.id));

  if (existingTasks.length > 0) {
    console.log(
      `Skipping tasks for ${userRow.email} (${existingTasks.length} already exist).`,
    );
    continue;
  }

  const seedRows = Array.from({ length: 10 }, (_, idx) => ({
    userId: userRow.id,
    title: `${demo.email.split("@")[0]} task #${idx + 1}`,
    status: STATUSES[idx % STATUSES.length],
    priority: PRIORITIES[idx % PRIORITIES.length],
  }));

  await dbInstance.db.insert(tasks).values(seedRows);
  insertedTaskCount += seedRows.length;
}

console.log(
  `Seed complete (${DEMO_USERS.length} demo users checked, ${insertedTaskCount} new tasks inserted).`,
);
