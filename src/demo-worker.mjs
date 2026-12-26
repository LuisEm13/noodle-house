import { PGlite } from "@electric-sql/pglite";
import { worker } from "@electric-sql/pglite/worker";
import { createExample } from "../local/demo-data.mjs";
import menu from "../supabase/sample-menu.sql?raw";
import examples from "../local/example.sql?raw";

const migrations = import.meta.glob("../supabase/migrations/*.sql", {
  eager: true,
  query: "?raw",
  import: "default",
});

worker({
  async init() {
    const db = new PGlite("idb://noodle-house-demo-v1");
    if (!(await db.query("select to_regnamespace('nh') as n")).rows[0].n) {
      await db.transaction(async (tx) => {
        await createExample(
          tx,
          Object.keys(migrations)
            .sort()
            .map((name) => migrations[name]),
        );
        await tx.exec(menu);
        await tx.exec(examples);
      });
    }
    return db;
  },
});
