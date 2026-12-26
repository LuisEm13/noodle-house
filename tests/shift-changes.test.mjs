import test from "node:test";
import assert from "node:assert/strict";
import { setup, call, user, read as readFile } from "../local/database.mjs";

test("Old demo hours upgrade once without losing time-ins or custom shifts", async (t) => {
  const db = await setup();
  t.after(() => db.close());
  await db.exec(readFile("local/roster.sql").replace("'21:00'", "'17:00'"));
  const owner = await user(db, "Owner"),
    employee = await user(db, "cashier@demo.local");
  await call(db, employee, { op: "clock_in" });
  const before = await call(db, owner);
  const custom = before.rosters[1];
  await call(db, owner, {
    op: "roster",
    ...custom.plan,
    revision: 1,
    end: "19:00",
    reason: "Special hours",
  });
  for (let i = 0; i < 2; i++)
    await db.exec(readFile("local/demo-shift-hours.sql"));
  const after = await call(db, owner);
  assert.deepEqual(after.attendance, before.attendance);
  assert.equal(after.rosters[1].plan.end, "19:00");
  assert.equal(after.rosters[0].revision, 2);
  assert.equal(after.rosters[0].plan.end, "21:00");
  const slot = after.schedule.find(
    (s) => s.id === before.attendance[0].assignment,
  );
  assert.equal(slot.retired, false);
  assert.equal(Date.parse(slot.ends) - Date.parse(slot.starts), 12 * 3600000);
});

test("Shift change requests", async (t) => {
  const db = await setup();
  t.after(() => db.close());
  const [owner, manager, a, b, c, d, trainee] = await Promise.all(
    [
      "Owner",
      "Manager",
      "cashier@demo.local",
      "kitchen@demo.local",
      "rina@demo.local",
      "luis@demo.local",
      "Trainee",
    ].map((x) => user(db, x)),
  );
  const read = (u = manager) => call(db, u);
  const run = (actor, op, data = {}, key) =>
    call(db, actor, { op, ...data }, null, null, key);
  const days = (
    await db.query("select (nh.day()+i)::text d from generate_series(1,12) i")
  ).rows.map((x) => x.d);
  const save = (date, staff, fields = {}) =>
    run(manager, "roster", {
      date,
      staff,
      kind: "Regular",
      start: "09:00",
      end: "21:00",
      ...fields,
    });
  for (const [i, date] of days.entries())
    await save(
      date,
      i % 2 ? [c, d] : [a, b],
      i === 0 ? { training: [{ actor: trainee, trainer: a }] } : {},
    );
  const team = async (date) =>
    (await read()).schedule.filter((s) => s.work_day === date && !s.retired);
  const check = async (date, names) => {
    const assigned = (await team(date)).filter((s) => s.counted && !s.absence);
    assert.equal(assigned.length, 2);
    for (const s of assigned) {
      assert.equal(Date.parse(s.starts), Date.parse(date + "T09:00:00+08:00"));
      assert.equal(Date.parse(s.ends), Date.parse(date + "T21:00:00+08:00"));
    }
    assert.deepEqual(new Set(assigned.map((s) => s.actor)), new Set(names));
  };
  const payload = async (i, kind = "Shift Swap", cover = c) => ({
    date: days[i],
    assignment: (await team(days[i])).find((s) => s.actor === a).id,
    revision: 1,
    kind,
    proposed: days[kind === "Shift Replacement" ? i : i + 1],
    proposedRevision: 1,
    cover: kind === "Schedule Change" ? undefined : cover,
    reason: "Family appointment",
  });
  const approve = (id, extra = {}, u = manager, key) =>
    run(u, "review_change", { id, status: "Approved", ...extra }, key);
  const find = async (id, u = manager) =>
    (await read(u)).shiftChanges?.find((x) => x.id === id);
  await t.test(
    "Employees can only propose their own shifts and cannot change either roster",
    async () => {
      const p = await payload(0);
      for (const invalid of [
        { reason: " " },
        { proposed: undefined },
        { assignment: null },
        { date: days[1] },
        { cover: a },
        { cover: b },
        { cover: trainee },
        { cover: null },
        { kind: "Emergency reassignment" },
        { revision: 2 },
      ]) {
        await assert.rejects(run(a, "request_change", { ...p, ...invalid }));
      }
      for (const u of [trainee, manager, b])
        await assert.rejects(run(u, "request_change", p));
      await assert.rejects(run(a, "emergency_reassign", p));
      await assert.rejects(run(a, "swap", {}));
      await assert.rejects(run(a, "roster", {}));
      const key = crypto.randomUUID();
      const id = await run(
        a,
        "request_change",
        { ...p, status: "Approved", requester: b },
        key,
      );
      assert.equal(
        await run(
          a,
          "request_change",
          { ...p, status: "Approved", requester: b },
          key,
        ),
        id,
      );
      await assert.rejects(run(a, "request_change", p), /already/);
      assert.equal((await find(id)).status, "Pending");
      assert.equal((await find(id)).requester, a);
      assert.equal((await read(owner)).pendingChanges, 1);
      assert.equal(await find(id, c), undefined);
      assert.equal(await find(id, b), undefined);
      for (const u of [a, b, c, trainee]) {
        await assert.rejects(approve(id, {}, u), /Manager/);
        await assert.rejects(
          run(u, "review_change", { id, status: "Rejected", reason: "test" }),
          /Manager/,
        );
      }
      await assert.rejects(run(c, "cancel_change", { id }), /requester/);
      await check(days[0], [a, b]);
      await check(days[1], [c, d]);
      assert.equal((await read()).rosterHistory.length, 12);
      await run(manager, "availability", {
        date: days[1],
        actor: a,
        reason: "Unavailable",
      });
      await assert.rejects(approve(id), /unavailable/);
      assert.equal((await find(id)).status, "Pending");
      await check(days[0], [a, b]);
      await check(days[1], [c, d]);
      await run(manager, "availability", {
        date: days[1],
        actor: a,
        available: true,
      });
      const retry = crypto.randomUUID();
      await approve(id, { cover: d }, owner, retry);
      await approve(id, { cover: d }, owner, retry);
      await assert.rejects(approve(id), /pending/);
      assert.equal((await find(id)).status, "Approved");
      await check(days[0], [c, b]);
      await check(days[1], [a, d]);
      assert.equal(
        (await team(days[0])).find((s) => s.actor === trainee).trainer,
        c,
      );
      for (const u of [a, c])
        assert.equal((await read(u)).shiftNotices[0].status, "Approved");
      assert.equal((await find(id, c)).reason, undefined);
      assert.equal(await find(id, d), undefined);
      const notice = (await read(a)).shiftNotices[0];
      await assert.rejects(run(c, "read_shift_notice", { id: notice.id }));
      await run(a, "read_shift_notice", { id: notice.id });
      assert.equal((await read(a)).shiftNotices, null);
      assert.equal((await read(c)).shiftNotices.length, 1);
      const log = (await read()).audit.filter(
        (r) => r.entity === "shift_changes" && r.record_id === id,
      );
      assert.deepEqual(
        log.map((r) => r.actor),
        [owner, a],
      );
      assert.equal(log[0].before_value.status, "Pending");
      assert.equal(log[0].after_value.status, "Approved");
      assert.equal(
        (await read()).rosterHistory.filter((h) => h.reason?.includes(id))
          .length,
        2,
      );
    },
  );
  await t.test(
    "Rejection notifies both parties, cancellation is final, and neither changes schedules",
    async () => {
      const p = await payload(2);
      let id = await run(a, "request_change", p);
      await assert.rejects(
        run(manager, "review_change", { id, status: "Rejected" }),
      );
      await run(manager, "review_change", {
        id,
        status: "Rejected",
        reason: "Training conflict",
      });
      assert.equal((await find(id, a)).decision_note, "Training conflict");
      for (const u of [a, c])
        assert.equal((await read(u)).shiftNotices[0].status, "Rejected");
      await assert.rejects(approve(id));
      id = await run(a, "request_change", p);
      await run(a, "cancel_change", { id });
      assert.equal((await find(id)).status, "Cancelled");
      assert.equal((await find(id)).decided_by, a);
      await assert.rejects(approve(id));
      await check(days[2], [a, b]);
      await check(days[3], [c, d]);
    },
  );
  await t.test(
    "A conflict across midnight blocks the cover and a failed second write rolls back the first",
    async () => {
      const p = await payload(2);
      // A legacy overnight assignment can overlap a different Manila calendar day.
      const legacy = await db.query(
        "insert into nh.schedule(actor,starts,ends) values($1,$2,$3) returning id",
        [c, days[1] + "T23:00:00+08:00", days[2] + "T10:00:00+08:00"],
      );
      await assert.rejects(run(a, "request_change", p), /overlapping/);
      await db.query("update nh.schedule set retired=true where id=$1", [
        legacy.rows[0].id,
      ]);
      const id = await run(a, "request_change", p);
      const before = await read();
      const noticesBefore = (await read(a)).shiftNotices;
      // Simulate failure after the first day's roster and history have been written.
      await db.exec(`create function nh.fail_test_day() returns trigger language plpgsql as $$
        begin
          if new.work_day = nh.day()+4 then raise exception 'Second day failed'; end if;
          return new;
        end $$;
        create trigger fail_test_day before update on nh.rosters for each row execute function nh.fail_test_day()`);
      await assert.rejects(approve(id), /Second day failed/);
      await check(days[2], [a, b]);
      await check(days[3], [c, d]);
      assert.equal((await find(id)).status, "Pending");
      assert.equal(
        (await read()).rosterHistory.length,
        before.rosterHistory.length,
      );
      assert.deepEqual((await read(a)).shiftNotices, noticesBefore);
      await run(a, "cancel_change", { id });
    },
  );
  await t.test(
    "Only available regular cover can replace one slot, even with competing proposals",
    async () => {
      const p = await payload(4, "Shift Replacement");
      await run(manager, "availability", {
        actor: c,
        date: p.date,
        reason: "Off",
      });
      await assert.rejects(run(a, "request_change", p), /available/);
      await run(manager, "availability", {
        actor: c,
        date: p.date,
        available: true,
      });
      for (const cover of [trainee, b, a, manager])
        await assert.rejects(run(a, "request_change", { ...p, cover }));
      const id = await run(a, "request_change", p);
      const competing = await run(b, "request_change", {
        ...p,
        assignment: (await team(days[4])).find((s) => s.actor === b).id,
      });
      await check(days[4], [a, b]);
      await approve(id);
      await assert.rejects(approve(competing), /changed/);
      await check(days[4], [c, b]);
      assert.equal((await find(competing)).status, "Pending");
    },
  );
  await t.test(
    "Partnerless requests require a manager to arrange coverage on both days",
    async () => {
      const p = await payload(6, "Schedule Change");
      await assert.rejects(run(a, "request_change", { ...p, cover: c }));
      const id = await run(a, "request_change", p);
      await assert.rejects(approve(id));
      await assert.rejects(approve(id, { cover: b, relieved: c }));
      await assert.rejects(approve(id, { cover: c, relieved: b }));
      await check(days[6], [a, b]);
      await check(days[7], [c, d]);
      await approve(id, { cover: d, relieved: c });
      await check(days[6], [d, b]);
      await check(days[7], [a, d]);
      for (const u of [a, c, d])
        assert.equal((await find(id, u)).status, "Approved");
    },
  );
  await t.test(
    "An emergency can fill approved leave but cannot silently approve a pending request",
    async () => {
      const p = await payload(8, "Shift Replacement");
      const id = await run(a, "request_change", p);
      await run(manager, "absence", {
        id: p.assignment,
        status: "Excused",
        reason: "Leave",
      });
      await assert.rejects(approve(id));
      await assert.rejects(
        run(manager, "emergency_reassign", { ...p, reason: "" }),
      );
      await assert.rejects(
        run(manager, "emergency_reassign", { ...p, cover: b }),
      );
      const emergency = await run(manager, "emergency_reassign", {
        ...p,
        cover: d,
        reason: "Cover leave",
      });
      await check(days[8], [d, b]);
      assert.equal((await find(emergency)).decided_by, manager);
      assert.equal((await find(emergency)).kind, "Emergency reassignment");
      await assert.rejects(approve(id));
      assert.equal((await find(id)).status, "Pending");
    },
  );
  await t.test(
    "Rechecking the second shift prevents partial saves and inaccessible RPC bypasses",
    async () => {
      const p = await payload(10);
      const id = await run(a, "request_change", p);
      await run(manager, "absence", {
        id: (await team(days[11])).find((s) => s.actor === d).id,
        status: "Excused",
        reason: "Leave",
      });
      await assert.rejects(approve(id));
      await check(days[10], [a, b]);
      assert.equal((await find(id)).status, "Pending");
      for (const sql of [
        "select * from nh.shift_changes",
        "select * from nh.shift_notices",
        "select * from nh.change_days",
        "select nh.change_command('{}')",
        "select nh.nh_write(gen_random_uuid(),'{}')",
      ])
        await assert.rejects(
          db.transaction((tx) =>
            tx.exec("set local role authenticated;" + sql),
          ),
          /permission denied/,
        );
    },
  );
});
