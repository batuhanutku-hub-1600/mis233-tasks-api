// Batuhan Utku Nalbant, 2022502012
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull().default("user"),
});

export const tasks = sqliteTable(
  "tasks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    status: text("status").notNull().default("todo"),
    priority: text("priority").notNull().default("medium"),
    attachment: text("attachment"),
    createdAt: integer("created_at"),
    updatedAt: integer("updated_at"),
    deletedAt: integer("deleted_at"),
  },
  (table) => [
    index("idx_tasks_user_status").on(table.userId, table.status),
  ],
);
