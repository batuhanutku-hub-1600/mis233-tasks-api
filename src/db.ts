// Batuhan Utku Nalbant, 2022502012
import { drizzle } from "drizzle-orm/libsql";
import { migrate as runMigrations } from "drizzle-orm/libsql/migrator";
import { type Client, createClient } from "@libsql/client";
import * as schema from "./schema.ts";
import { Pool } from "./pool.ts";

export type Db = ReturnType<typeof createDb>;

export type CreateDbOptions = {
  logger?: boolean;
  poolSize?: number;
  authToken?: string;
};

function isRemoteUrl(url: string): boolean {
  return url.startsWith("libsql://") || url.startsWith("https://") ||
    url.startsWith("http://");
}

/** Open a database with a pool of libSQL clients. */
export function createDb(url: string, options: CreateDbOptions = {}) {
  const poolSize = options.poolSize ?? 5;
  const authToken = options.authToken;
  const clients: Client[] = [];

  for (let i = 0; i < poolSize; i++) {
    clients.push(createClient(authToken ? { url, authToken } : { url }));
  }

  const pool = new Pool<Client>(clients);
  const client = clients[0];
  const db = drizzle(client, { schema, logger: options.logger ?? false });

  let pragmasInitialized = false;
  async function ensurePragmas() {
    if (pragmasInitialized) return;
    if (!isRemoteUrl(url)) {
      for (const c of clients) {
        await c.execute("PRAGMA journal_mode=WAL");
        await c.execute("PRAGMA busy_timeout=5000");
      }
    }
    pragmasInitialized = true;
  }

  async function withPooledDb<R>(
    fn: (pooledDb: ReturnType<typeof drizzle<typeof schema>>) => Promise<R>,
  ): Promise<R> {
    await ensurePragmas();
    return await pool.use(async (borrowedClient) => {
      const pooledDb = drizzle(borrowedClient, {
        schema,
        logger: options.logger ?? false,
      });
      return await fn(pooledDb);
    });
  }

  return { db, client, pool, clients, ensurePragmas, withPooledDb };
}

/** Run generated Drizzle migrations from `migrationsFolder`. */
export async function migrate(
  { db, ensurePragmas }: Db,
  { migrationsFolder = "./drizzle" }: { migrationsFolder?: string } = {},
) {
  await runMigrations(db, { migrationsFolder });
  await ensurePragmas();
}
