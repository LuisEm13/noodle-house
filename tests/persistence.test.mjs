import { setup, user, call, proofFile } from "../local/database.mjs";
import sharp from "sharp";
import { saveDatabase } from "../local/server.mjs";
import { readFileSync, mkdirSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

test("local database retains changes across a clean restart", async () => {
  mkdirSync("test-results", { recursive: true });
  const path = "test-results/restart.tar.gz";
  const db = await setup();
  const owner = await user(db, "Owner");
  await call(db, owner, { op: "customer", name: "Restart example" });
  const photo = (await sharp("public/dish-0.webp").jpeg().toBuffer()).toString(
    "base64",
  );
  const proof = await proofFile(db, owner, { photo });
  await saveDatabase(db, path);
  await db.close();
  const restored = await setup(new Blob([readFileSync(path)]));
  assert.equal(
    (await call(restored, owner)).customers[0].name,
    "Restart example",
  );
  assert.equal(await proofFile(restored, owner, { path: proof }), photo);
  await restored.close();
});
