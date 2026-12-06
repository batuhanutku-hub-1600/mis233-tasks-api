// Batuhan Utku Nalbant, 2022502012
import { assert, assertEquals } from "@std/assert";
import { Pool } from "../src/pool.ts";

Deno.test("Pool caps concurrency at 3 for 20 concurrent jobs and finishes all 20", async () => {
  const pool = new Pool<number>([1, 2, 3]);
  let active = 0;
  let maxActive = 0;
  let completed = 0;

  const jobs = Array.from(
    { length: 20 },
    (_, idx) =>
      pool.use(async (connId) => {
        assert(connId === 1 || connId === 2 || connId === 3);
        active += 1;
        if (active > maxActive) {
          maxActive = active;
        }
        await new Promise((resolve) => setTimeout(resolve, 15));
        active -= 1;
        completed += 1;
        return idx;
      }),
  );

  const results = await Promise.all(jobs);
  assertEquals(results.length, 20);
  assertEquals(completed, 20);
  assertEquals(maxActive, 3);
  assertEquals(active, 0);
});
