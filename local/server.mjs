import { setup, read, request } from "./database.mjs";
import { mkdirSync, existsSync, readFileSync } from "node:fs";
import { writeFile, rename } from "node:fs/promises";
export async function saveDatabase(db, path) {
  const dump = await db.dumpDataDir("gzip");
  await writeFile(path + ".next", new Uint8Array(await dump.arrayBuffer()));
  await rename(path + ".next", path);
}
export default async function server(middleware, port = 5173) {
  mkdirSync(".local", { recursive: true });
  // Keep the original demo archive and isolate concurrent local previews.
  const path = `.local/cart-demo-${port}.tar.gz`;
  const persist = !process.env.NH_UI_TEST;
  const first = !persist || !existsSync(path);
  const db = await setup(first ? null : new Blob([readFileSync(path)]));
  let saving = Promise.resolve();
  if (first)
    await db.transaction(async (tx) => {
      await tx.exec(read("supabase/sample-menu.sql"));
      await tx.exec(read("local/example.sql"));
      await tx.exec(read("local/roster.sql"));
    });
  if (first && persist) await saveDatabase(db, path);
  middleware.use("/__example", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      if (
        req.method !== "POST" ||
        req.headers["content-type"] !== "application/json" ||
        !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
          req.socket.remoteAddress,
        )
      )
        throw Error("Loopback only");
      let data = "";
      for await (const c of req) {
        data += c;
        if (data.length > 4500000) throw Error("File too large");
      }
      const payload = JSON.parse(data);
      const { command, proof } = payload;
      const result = await request(db, payload);
      if ((command || proof?.photo) && persist) {
        const commit = saving.then(() => saveDatabase(db, path));
        saving = commit.catch(() => {});
        await commit;
      }
      res.end(JSON.stringify({ result }));
    } catch (e) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: e.message }));
    }
  });
  return db;
}
