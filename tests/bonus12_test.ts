// Batuhan Utku Nalbant, 2022502012
import { pathToFileURL } from "node:url";
import { assert, assertEquals } from "@std/assert";
import { createApp } from "../src/app.ts";
import { createDb, migrate } from "../src/db.ts";

async function registerAndLogin(
  app: ReturnType<typeof createApp>,
  email: string,
  password = "Password123!",
) {
  const regRes = await app.request("/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assertEquals(regRes.status, 201);

  const loginRes = await app.request("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assertEquals(loginRes.status, 200);
  const { token } = await loginRes.json();
  return token as string;
}

Deno.test("Bonus 12: rejects non-file (400), oversized file (413), unsupported type (415), and supports owner upload/download", async () => {
  const tempFile = await Deno.makeTempFile({ suffix: ".db" });
  const dbUrl = pathToFileURL(tempFile).href;
  const dbInstance = createDb(dbUrl);
  await migrate(dbInstance);
  const app = createApp(dbInstance);

  let storedName: string | undefined;

  try {
    const ownerToken = await registerAndLogin(app, "owner12@example.com");
    const otherToken = await registerAndLogin(app, "other12@example.com");

    const createRes = await app.request("/api/tasks", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ title: "Attach screenshot" }),
    });
    assertEquals(createRes.status, 201);
    const task = await createRes.json();
    const taskId = task.id as number;

    // 1. Missing / non-File -> 400
    const badForm = new FormData();
    badForm.append("file", "not-a-file");
    const res400 = await app.request(`/api/tasks/${taskId}/attachment`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: badForm,
    });
    assertEquals(res400.status, 400);

    // 2. Oversized file (> 1,000,000 bytes) -> 413
    const bigBytes = new Uint8Array(1_000_001);
    const bigFile = new File([bigBytes], "huge.png", { type: "image/png" });
    const bigForm = new FormData();
    bigForm.append("file", bigFile);
    const res413 = await app.request(`/api/tasks/${taskId}/attachment`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: bigForm,
    });
    assertEquals(res413.status, 413);

    // 3. Disallowed MIME type -> 415
    const textFile = new File(["hello"], "note.txt", { type: "text/plain" });
    const badTypeForm = new FormData();
    badTypeForm.append("file", textFile);
    const res415 = await app.request(`/api/tasks/${taskId}/attachment`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: badTypeForm,
    });
    assertEquals(res415.status, 415);

    // 4. Valid PNG upload -> 201, stored under UUID name (not "a.png")
    const pngPayload = new Uint8Array([
      137,
      80,
      78,
      71,
      13,
      10,
      26,
      10,
      1,
      2,
      3,
      4,
    ]);
    const validFile = new File([pngPayload], "a.png", { type: "image/png" });
    const okForm = new FormData();
    okForm.append("file", validFile);
    const uploadRes = await app.request(`/api/tasks/${taskId}/attachment`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: okForm,
    });
    assertEquals(uploadRes.status, 201);
    const updatedTask = await uploadRes.json();
    assert(typeof updatedTask.attachment === "string");
    assert(!updatedTask.attachment.includes("a.png"));
    assert(updatedTask.attachment.endsWith(".png"));
    storedName = updatedTask.attachment as string;

    // 5. Owner can download with matching Content-Type and bytes; other user gets 404
    const dlRes = await app.request(`/api/tasks/${taskId}/attachment`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assertEquals(dlRes.status, 200);
    assertEquals(dlRes.headers.get("content-type"), "image/png");
    const downloadedBytes = new Uint8Array(await dlRes.arrayBuffer());
    assertEquals(Array.from(downloadedBytes), Array.from(pngPayload));

    const otherDlRes = await app.request(`/api/tasks/${taskId}/attachment`, {
      headers: { Authorization: `Bearer ${otherToken}` },
    });
    assertEquals(otherDlRes.status, 404);
  } finally {
    if (storedName) {
      await Deno.remove(`uploads/${storedName}`).catch(() => {});
    }
    await Deno.remove(tempFile).catch(() => {});
  }
});
