// Batuhan Utku Nalbant, 2022502012
import { createApp, purgeOldDone } from "./app.ts";
import { getConfig } from "./config.ts";
import { createDb, migrate } from "./db.ts";

const config = getConfig();
const dbInstance = createDb(config.databaseUrl, {
  authToken: config.tursoAuthToken,
});
await migrate(dbInstance);

const kv = await Deno.openKv();

Deno.cron("purge", "0 3 * * *", async () => {
  const removed = await purgeOldDone(dbInstance, 30);
  console.log(JSON.stringify({ job: "purge", removed }));
});

const app = createApp(dbInstance, { kv });

Deno.serve({ port: config.port }, app.fetch);
