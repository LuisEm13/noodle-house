import test from "node:test";
import assert from "node:assert/strict";
import { setup, user, call, read } from "../local/database.mjs";
import { PGlite } from "@electric-sql/pglite";
import { readdirSync } from "node:fs";
import { createExample } from "../local/demo-data.mjs";

test("Existing demos keep old Maya receipts and reject new Maya payments", async (t) => {
  const previous = new PGlite("memory://");
  const files = readdirSync("supabase/migrations")
    .filter((f) => f.startsWith("20261226"))
    .sort();
  await previous.transaction((tx) =>
    createExample(
      tx,
      files.map((f) => read("supabase/migrations/" + f)),
    ),
  );
  const owner = await user(previous, "Owner");
  await previous.query(
    "insert into nh.payments(number,method,amount,tendered,reference,actor) values('OLD-1','Maya',50,50,'DEMO-OLD',$1)",
    [owner],
  );
  const snapshot = await previous.dumpDataDir("gzip");
  await previous.close();
  const db = await setup(snapshot);
  t.after(() => db.close());
  const view = await call(db, owner);
  assert.deepEqual(view.settings.methods, ["Cash", "GCash"]);
  assert.equal(view.summary.maya, 50);
  await assert.rejects(
    call(db, owner, {
      op: "pay",
      orders: [],
      payments: [
        { method: "Maya", amount: 50, verified: true, reference: "DEMO-NEW" },
      ],
    }),
    /Payment method unavailable/,
  );
  assert.equal((await db.query("select * from nh.payments")).rows.length, 1);
});

test("Leave approval covers every shift and protects employee availability", async (t) => {
  const db = await setup();
  t.after(() => db.close());
  await db.exec(read("local/roster.sql"));
  const [a, b, c, m, n] = await Promise.all(
    [
      "cashier@demo.local",
      "kitchen@demo.local",
      "rina@demo.local",
      "Manager",
      "Trainee",
    ].map((x) => user(db, x)),
  );
  const [today, tomorrow, next] = (
    await db.query("select work_day::text d from nh.rosters order by work_day")
  ).rows.map((r) => r.d);
  const submit = {
    op: "request_leave",
    start: tomorrow,
    end: next,
    kind: "Vacation",
    reason: "Sample leave",
  };
  const id = await call(db, c, submit);
  const review = { op: "review_leave", id, status: "Approved" };
  const get = async (employee) =>
    (await call(db, employee, null, today, next, undefined, "Leave Requests"))
      .leaveRequests || [];
  assert.equal((await get(b)).length, 0);
  await assert.rejects(call(db, c, submit), /overlap/);
  await assert.rejects(call(db, c, review), /Manager/);
  await assert.rejects(call(db, m, { op: "cancel_leave", id }), /requester/);
  const [pending] = await get(m);
  assert.equal(pending.status, "Pending");
  const [s1, s2] = pending.assignments;
  assert.ok(s1.available.includes(a) && s2.available.includes(b));
  await assert.rejects(
    call(db, m, { ...review, covers: { [s1.id]: a, [s2.id]: a } }),
    /replacement/,
  );
  assert.equal((await get(m))[0].assignments[0].id, s1.id);
  const approved = { ...review, covers: { [s1.id]: a, [s2.id]: b } };
  const key = crypto.randomUUID();
  for (let i = 0; i < 2; i++)
    assert.equal(await call(db, m, approved, null, null, key), id);
  await assert.rejects(call(db, m, approved), /unavailable/);
  const [result] = await get(c);
  assert.equal(result.status, "Approved");
  assert.equal(result.decided_by, m);
  assert.deepEqual(result.covers, { [tomorrow]: a, [next]: b });
  const view = await call(db, m);
  assert.equal(view.unavailable.filter((u) => u.actor === c).length, 2);
  for (const d of [tomorrow, next]) {
    const team = view.schedule.filter(
      (s) => s.work_day === d && !s.retired && s.counted,
    );
    assert.equal(team.length, 2);
    assert.ok(!team.some((s) => s.actor === c));
    assert.ok(
      view.schedule.find(
        (s) =>
          s.actor === c &&
          s.work_day === d &&
          s.retired &&
          s.absence === "Excused",
      ),
    );
  }
  await assert.rejects(
    call(db, m, { op: "availability", available: true, date: next, actor: c }),
    /approved leave/,
  );
  const cancel = await call(db, b, submit);
  await call(db, b, { op: "cancel_leave", id: cancel });
  const reject = await call(db, b, submit);
  await assert.rejects(
    call(db, m, { ...review, id: reject, status: "Rejected" }),
  );
  await call(db, m, {
    ...review,
    id: reject,
    status: "Rejected",
    note: "Pick another date",
  });
  assert.deepEqual(
    (await get(b)).map((r) => r.status),
    ["Rejected", "Cancelled"],
  );
  const trainee = await call(db, n, {
    ...submit,
    start: tomorrow,
    end: tomorrow,
  });
  await call(db, m, { ...review, id: trainee });
  assert.equal((await get(n))[0].status, "Approved");
  assert.equal((await call(db, m)).pendingLeave, 0);
  assert.deepEqual(view.settings.methods, ["Cash", "GCash"]);
  await assert.rejects(
    call(db, await user(db, "Owner"), {
      op: "settings",
      methods: ["Cash", "Maya"],
    }),
    /unavailable/,
  );
  await assert.rejects(
    call(db, m, { op: "expense", method: "Maya" }),
    /unavailable/,
  );
});
