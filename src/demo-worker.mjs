import { PGlite } from "@electric-sql/pglite";
import { worker } from "@electric-sql/pglite/worker";
import { createExample, timeInSchema } from "../local/demo-data.mjs";
import menu from "../supabase/sample-menu.sql?raw";
import examples from "../local/example.sql?raw";
import roster from "../local/roster.sql?raw";
import demoShiftHours from "../local/demo-shift-hours.sql?raw";
import staffing from "../supabase/migrations/20261226000700_staffing.sql?raw";
import shiftChanges from "../supabase/migrations/20261226000800_shift_changes.sql?raw";
import leavePayments from "../supabase/migrations/20270102000100_leave_payments.sql?raw";
import orderTypes from "../supabase/migrations/20270102000200_order_types.sql?raw";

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
        await tx.exec(roster);
      });
    } else if (
      !(await db.query("select to_regclass('nh.rosters') as n")).rows[0].n
    ) {
      await db.transaction(async (tx) => {
        await tx.exec(staffing);
        await tx.exec(roster);
      });
    }
    if (
      !(await db.query("select to_regclass('nh.shift_changes') as n")).rows[0].n
    )
      await db.transaction((tx) => tx.exec(shiftChanges));
    await db.exec(demoShiftHours);
    if (
      !(await db.query("select to_regclass('nh.leave_requests') as n")).rows[0]
        .n
    )
      await db.transaction((tx) => tx.exec(leavePayments));
    if (
      !(await db.query("select to_regprocedure('nh.check_order_kind()') as n"))
        .rows[0].n
    )
      await db.transaction((tx) => tx.exec(orderTypes));
    await db.exec(timeInSchema);
    return db;
  },
});
