import { PGliteWorker } from "@electric-sql/pglite/worker";
import { runExample } from "../local/demo-data.mjs";
import type { Row } from "./lib";

// The worker coordinates tabs on one origin. No demo request leaves the browser.
const worker = new Worker(new URL("./demo-worker.mjs", import.meta.url), {
  type: "module",
});
const db = new PGliteWorker(worker, { id: "noodle-house-demo-v1" });

async function validatePhoto(photo: string) {
  const bytes = Uint8Array.from(atob(photo), (c) => c.charCodeAt(0));
  if (bytes.length > 3000000 || bytes[0] !== 255 || bytes[1] !== 216)
    throw Error("Invalid proof photo");
  const bitmap = await createImageBitmap(
    new Blob([bytes], { type: "image/jpeg" }),
  );
  bitmap.close();
  return bytes;
}

export async function browserRequest(role: string, payload: Row) {
  await db.waitReady;
  return runExample(db, { role, ...payload }, validatePhoto);
}
