import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import {
  localStorageSchema,
  timeInSchema,
  createExample,
  user,
  call,
  storeProof,
  runExample,
} from "./demo-data.mjs";
export { user, call };
export const read = (path) => readFileSync(path, "utf8");
export async function setup(snapshot) {
  const db = new PGlite("memory://", snapshot ? { loadDataDir: snapshot } : {});
  if ((await db.query("select to_regnamespace('nh') as n")).rows[0].n) {
    // Upgrade pre-photo snapshots without replacing the saved menu or sales.
    if (!(await db.query("select to_regnamespace('storage') as n")).rows[0].n)
      await db.transaction(async (tx) => {
        await tx.exec(localStorageSchema);
        for (const file of ["200_orders", "300_reporting", "400_commands"]) {
          const sql = read("supabase/migrations/20261226000" + file + ".sql")
            .replaceAll("create function ", "create or replace function ")
            .replaceAll("create view ", "create or replace view ");
          await tx.exec(sql);
        }
        await tx.exec(read("supabase/migrations/20261226000500_storage.sql"));
        await tx.exec(
          read("supabase/migrations/20261226000600_gcash_proof.sql"),
        );
      });
    if (!(await db.query("select to_regclass('nh.rosters') as n")).rows[0].n)
      await db.transaction(async (tx) => {
        await tx.exec(read("supabase/migrations/20261226000700_staffing.sql"));
        await tx.exec(read("local/roster.sql"));
      });
    if (
      !(await db.query("select to_regclass('nh.shift_changes') as n")).rows[0].n
    )
      await db.transaction((tx) =>
        tx.exec(read("supabase/migrations/20261226000800_shift_changes.sql")),
      );
    // The browser worker also upgrades old sample hours when opening a saved demo.
    await db.exec(read("local/demo-shift-hours.sql"));
    if (
      !(await db.query("select to_regclass('nh.leave_requests') as n")).rows[0]
        .n
    )
      await db.transaction((tx) =>
        tx.exec(read("supabase/migrations/20270102000100_leave_payments.sql")),
      );
    if (
      !(await db.query("select to_regprocedure('nh.check_order_kind()') as n"))
        .rows[0].n
    )
      await db.transaction((tx) =>
        tx.exec(read("supabase/migrations/20270102000200_order_types.sql")),
      );
    await db.exec(timeInSchema);
    return db;
  }
  const migrations = readdirSync("supabase/migrations")
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => read("supabase/migrations/" + name));
  await db.transaction((tx) => createExample(tx, migrations));
  await db.exec(timeInSchema);
  return db;
}
async function validatePhoto(photo) {
  const bytes = Buffer.from(photo, "base64");
  if (
    bytes.length > 3000000 ||
    bytes.length < 10 ||
    bytes.readUInt16BE(0) !== 0xffd8 ||
    bytes.readUInt16BE(bytes.length - 2) !== 0xffd9
  )
    throw Error("Invalid proof photo");
  const { default: sharp } = await import("sharp");
  await sharp(bytes, { limitInputPixels: 4000000 }).resize(1, 1).toBuffer();
  return bytes;
}
export const proofFile = (db, id, proof) =>
  storeProof(db, id, proof, validatePhoto);
export const request = (db, payload) => runExample(db, payload, validatePhoto);
if (process.argv[1]?.endsWith("database.mjs"))
  try {
    const db = await setup();
    console.log((await call(db, await user(db, "Owner"))).summary);
    await db.close();
  } catch (e) {
    console.log(e.message, e.where);
    process.exitCode = 1;
  }
