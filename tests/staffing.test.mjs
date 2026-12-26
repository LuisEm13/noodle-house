import test from "node:test";
import assert from "node:assert/strict";
import { setup, call, user, read } from "../local/database.mjs";

test("All-around staffing and training", async (t) => {
  const db = await setup();
  t.after(() => db.close());
  await db.exec(read("supabase/sample-menu.sql"));
  const [owner, manager, a, b, c, d, trainee] = await Promise.all(
    [
      "Owner",
      "Manager",
      "cashier@demo.local",
      "kitchen@demo.local",
      "rina@demo.local",
      "luis@demo.local",
      "Trainee",
    ].map((r) => user(db, r)),
  );
  const [today, tomorrow, after, past] = (
    await db.query("select (nh.day()+n)::text d from unnest(array[0,1,2,-1]) n")
  ).rows.map((r) => r.d);
  const view = (actor = owner) => call(db, actor);
  const run = (op, values = {}, actor = manager, key) =>
    call(db, actor, { op, ...values }, null, null, key);
  const plan = (date, staff, changes = {}, actor = manager) =>
    run(
      "roster",
      {
        date,
        staff,
        kind: "Regular",
        start: "08:00",
        end: "16:00",
        ...changes,
      },
      actor,
    );
  const dayTeam = async (date) =>
    (await view()).schedule.filter((s) => s.work_day === date && !s.retired);
  const swap = (first, second, otherRevision = 1) =>
    run("swap", {
      date: tomorrow,
      other: after,
      first,
      second,
      revision: 1,
      otherRevision,
      reason: "Employee request",
    });
  await t.test(
    "Only management can create a complete plan for available, distinct regular staff",
    async () => {
      for (const x of [a, trainee])
        await assert.rejects(plan(today, [a, b], {}, x), /Permission/);
      await assert.rejects(run("schedule", { actor: a }), /Unknown/);
      for (const ids of [[a], [a, b, c], [a, a], [owner, b], [a, trainee]])
        await assert.rejects(plan(today, ids));
      await assert.rejects(plan(today, [a, b], { end: "07:00" }));
      await assert.rejects(plan(past, [a, b]));
      await assert.rejects(
        plan(today, [a, b], { training: [{ actor: trainee, trainer: c }] }),
      );
      await assert.rejects(
        plan(today, [a, b], { training: [{ actor: a, trainer: b }] }),
      );
      await run("availability", { actor: c, date: today, reason: "Leave" });
      await assert.rejects(plan(today, [a, c]), /unavailable/);
      await plan(today, [a, b], { training: [{ actor: trainee, trainer: a }] });
      assert.equal((await dayTeam(today)).length, 3);
      await assert.rejects(plan(today, [a, b]), /changed/);
      await assert.rejects(
        run("availability", { actor: a, date: today, reason: "Leave" }),
      );
      await assert.rejects(run("clock_in", {}, c), /No assigned/);
      assert.equal((await view(c)).orders, undefined);
    },
  );
  await t.test(
    "Both scheduled employees can run the same counter, kitchen and stock tasks",
    async () => {
      const item = (await view()).ingredients.find(
        (i) => i.name === "Bottled Water",
      );
      await run("stock", {
        ingredient: item.id,
        kind: "Count",
        unit: item.unit,
        qty: 10,
        reason: "Opening inventory",
      });
      const product = (await view()).products.find((p) => p.code === "NH115");
      for (const [seller, other] of [
        [a, b],
        [b, a],
      ]) {
        const data = await view(seller);
        assert.equal(data.me.onDuty, true);
        assert.equal(data.ingredients[0].cost, undefined);
        await assert.rejects(run("stock", {}, seller));
        await assert.rejects(plan(tomorrow, [a, b], {}, seller));
        await run(
          "duty",
          { task: "Cleaning and sanitation", done: true },
          seller,
        );
        const ticket = await run(
          "sale",
          {
            kind: "Takeout",
            lines: [{ product: product.id, price: 15, qty: 1 }],
          },
          seller,
        );
        const shift = await run(
          "open",
          { opening: 0, terminal: "Stall" },
          other,
        );
        await run(
          "pay",
          { orders: [ticket], payments: [{ method: "Cash", amount: 15 }] },
          other,
        );
        for (const status of ["Preparing", "Ready", "Completed"])
          await run("status", { id: ticket, status }, other);
        await run("close", { id: shift, actual: 15 }, other);
      }
      assert.equal((await view()).summary.gross, 30);
      assert.equal((await view()).duties[0].actor, b);
    },
  );
  await t.test(
    "Leave and substitutions preserve old assignments and reasoned calendar revisions",
    async () => {
      const slot = (await dayTeam(today)).find((s) => s.actor === b);
      await run("absence", {
        id: slot.id,
        status: "Excused",
        reason: "Approved leave",
      });
      assert.equal((await view(b)).orders, undefined);
      await assert.rejects(run("clock_in", {}, b));
      await assert.rejects(plan(today, [a, d], { revision: 1 }), /reason/);
      await plan(today, [a, d], {
        revision: 1,
        reason: "Cover for leave",
        training: [{ actor: trainee, trainer: a }],
      });
      const data = await view();
      assert.equal(
        data.schedule.find((s) => s.id === slot.id).absence,
        "Excused",
      );
      assert.equal(data.schedule.find((s) => s.id === slot.id).retired, true);
      assert.equal(data.rosterHistory.length, 2);
      assert.equal(data.rosterHistory[0].reason, "Cover for leave");
      await assert.rejects(
        plan(today, [a, b], { revision: 2, reason: "Return" }),
        /absent/,
      );
    },
  );
  await t.test(
    "Cross-day swaps roll back together and check for conflicts and stale revisions",
    async () => {
      await plan(tomorrow, [a, b]);
      await plan(after, [c, d]);
      await run("availability", { actor: a, date: after, reason: "Class" });
      await assert.rejects(swap(a, c), /unavailable/);
      assert.ok((await dayTeam(tomorrow)).some((s) => s.actor === a));
      await run("availability", { actor: a, date: after, available: true });
      await assert.rejects(swap(a, c, 2), /changed/);
      await swap(a, c);
      assert.deepEqual(
        new Set((await dayTeam(tomorrow)).map((s) => s.actor)),
        new Set([c, b]),
      );
      assert.deepEqual(
        new Set((await dayTeam(after)).map((s) => s.actor)),
        new Set([a, d]),
      );
      await assert.rejects(swap(a, c));
    },
  );
  await t.test(
    "Attendance is linked and audited, with protected trainee permissions",
    async () => {
      const slot = (await dayTeam(today)).find((s) => s.actor === trainee);
      assert.equal(slot.trainer, a);
      assert.equal(slot.counted, false);
      for (const op of [
        "open",
        "sale",
        "pay",
        "status",
        "duty",
        "training",
        "roster",
        "employee",
        "attendance",
        "absence",
      ])
        await assert.rejects(run(op, {}, trainee));
      const punch = await run("clock_in", {}, trainee);
      await assert.rejects(run("clock_in", {}, trainee));
      assert.equal((await view(trainee)).attendance[0].assignment, slot.id);
      await assert.rejects(
        run("absence", { id: slot.id, status: "Absent", reason: "Conflict" }),
      );
      await run("clock_out", {}, trainee);
      const edit = {
        id: punch,
        start: today + "T00:00+08:00",
        end: "",
        breaks: 0,
      };
      await assert.rejects(run("attendance", edit));
      await run("attendance", { ...edit, reason: "Missed punch" });
      assert.ok(
        (await view()).audit.some(
          (x) =>
            x.action === "attendance" &&
            x.reason === "Missed punch" &&
            x.before_value.finished,
        ),
      );
      await run("clock_out", {}, trainee);
      await run("training", {
        actor: trainee,
        trainer: a,
        progress: 75,
        evaluation: "Ready to pack orders",
      });
      assert.equal((await view(trainee)).training[0].progress, 75);
      await assert.rejects(
        plan(tomorrow, [c, trainee], {
          kind: "Exception",
          reason: "Cover",
          revision: 2,
          trainer: c,
        }),
        /approval/,
      );
      await plan(tomorrow, [c, trainee], {
        kind: "Exception",
        reason: "Cover",
        revision: 2,
        trainer: c,
        authorizeTrainee: true,
      });
      assert.equal(
        (await dayTeam(tomorrow)).find((s) => s.actor === trainee).counted,
        true,
      );
      assert.equal((await view(trainee)).me.onDuty, false);
      const promoted = {
        id: trainee,
        email: "nina@demo.local",
        name: "Nina Lim",
        role: "Staff",
        reason: "Passed evaluation",
      };
      await assert.rejects(run("employee", promoted, owner), /promotion/);
      await assert.rejects(
        run("employee", { ...promoted, promote: true }, owner),
        /Reassign/,
      );
      await plan(tomorrow, [c], {
        revision: 3,
        reason: "Special arrangements",
        kind: "Exception",
      });
      await run("employee", { ...promoted, promote: true }, owner);
      assert.equal((await view(trainee)).me.role, "Staff");
      assert.equal((await view(trainee)).me.onDuty, false);
      assert.equal((await view(trainee)).training.length, 1);
      await run(
        "employee",
        {
          id: b,
          email: "kitchen@demo.local",
          name: "Leo",
          role: "Staff",
          employment: "Resigned",
        },
        owner,
      );
      await assert.rejects(view(b));
      await assert.rejects(
        plan(tomorrow, [a, b], { reason: "Invalid", revision: 4 }),
      );
      await plan(tomorrow, [], {
        kind: "Closed",
        revision: 4,
        reason: "Maintenance",
      });
      assert.equal((await dayTeam(tomorrow)).length, 0);
    },
  );
});
