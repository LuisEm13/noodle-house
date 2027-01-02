import test from "node:test";
import assert from "node:assert/strict";
import { setup, user, read, call } from "../local/database.mjs";
test("Additional controls, reporting, and private Storage policy checks", async (t) => {
  const db = await setup();
  t.after(() => db.close());
  const owner = await user(db, "Owner"),
    mgr = await user(db, "Manager"),
    kitchen = await user(db, "kitchen@demo.local"),
    cashier = await user(db, "cashier@demo.local");
  const run = (op, p = {}, u = owner) => call(db, u, { op, ...p });
  const view = (id = owner) => call(db, id);
  const date = (await db.query("select nh.day()::text d")).rows[0].d;
  const storage = (actor, statement) =>
    db.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [
        actor,
      ]);
      await tx.exec("set local role authenticated");
      return (await tx.query(statement)).rows;
    });
  await storage(
    mgr,
    "insert into storage.objects(bucket_id) values('nh-documents')",
  );
  await assert.rejects(
    storage(
      cashier,
      "insert into storage.objects(bucket_id) values('nh-images')",
    ),
  );
  assert.equal(
    (await storage(kitchen, "select * from storage.objects")).length,
    0,
  );
  assert.equal(
    (await storage(owner, "select * from storage.objects")).length,
    1,
  );
  await run(
    "roster",
    {
      date,
      kind: "Regular",
      staff: [cashier, kitchen],
      start: "08:00",
      end: "17:00",
    },
    mgr,
  );
  await assert.rejects(
    run(
      "roster",
      {
        date,
        kind: "Regular",
        staff: [cashier, cashier],
        start: "09:00",
        end: "16:00",
        reason: "Duplicate",
        revision: 1,
      },
      mgr,
    ),
  );
  assert.equal((await view(kitchen)).schedule.length, 2);
  const a = await run("clock_in", {}, cashier);
  await run(
    "attendance",
    {
      id: a,
      start: date + "T00:00+08:00",
      end: "",
      breaks: 0,
      reason: "Missed punch",
    },
    mgr,
  );
  assert.equal(
    (await view(cashier)).attendance[0].assignment,
    (await view(cashier)).schedule.find((s) => s.actor === cashier).id,
  );
  const ingredient = await run("ingredient", {
    name: "Test drink",
    category: "Drinks",
    unit: "ml",
    minimum: 100,
    cost: 0.01,
  });
  await run("stock", {
    ingredient,
    kind: "Count",
    unit: "L",
    qty: 2,
    reason: "Delivery",
  });
  const category = await run("category", { name: "Iced drinks" });
  const product = await run("product", {
    name: "Lemon",
    code: "L",
    category,
    price: 40,
    recipe: [{ ingredient, qty: 250 }],
  });
  await run("settings", { tax: 5, max_discount: 10 });
  const dineIn = { kind: "Dine-in", lines: [{ product, qty: 1, price: 40 }] };
  const walkIn = await run("sale", dineIn, cashier);
  assert.deepEqual(
    (await view()).orders.find((o) => o.id === walkIn).details,
    {},
  );
  await run(
    "status",
    { id: walkIn, status: "Cancelled", reason: "Testing walk-in" },
    mgr,
  );
  const named = await run(
    "sale",
    {
      ...dineIn,
      details: {
        name: " Mia ",
        note: "Less sauce",
        table: "5",
        guests: 4,
        contact: "old",
      },
    },
    cashier,
  );
  const bill = (await view()).orders.find((o) => o.id === named);
  assert.equal(bill.customer, null);
  assert.deepEqual(bill.details, { name: "Mia", note: "Less sauce" });
  assert.deepEqual(
    (
      await call(db, kitchen, null, date, date, undefined, "Kitchen Display")
    ).orders.find((o) => o.id === named).details,
    { note: "Less sauce" },
  );
  await run(
    "status",
    { id: named, status: "Cancelled", reason: "Testing named walk-in" },
    mgr,
  );
  const legacy = {
    kind: "Delivery",
    details: { name: "Lisa", contact: "001", address: "Market", fee: 10 },
    lines: [{ product, qty: 1, price: 40, discount: 4 }],
  };
  for (const op of ["sale", "hold"])
    await assert.rejects(run(op, legacy, cashier), /Choose Dine-in or Takeout/);
  const draft = { ...legacy, kind: "Takeout" };
  const hold = await run("hold", draft, cashier);
  assert.equal((await view()).ingredients[0].stock, 2000);
  const id = await run("sale", { ...draft, resume: hold }, cashier);
  await assert.rejects(run("sale", { ...draft, resume: hold }, cashier));
  const data = await view();
  assert.deepEqual(data.orders.find((o) => o.id === id).details, {
    name: "Lisa",
  });
  assert.equal(data.summary.net, 36);
  assert.equal(data.summary.tax, 1.8);
  assert.equal(data.summary.outstanding, 37.8);
  await run("product", {
    id: product,
    name: "New lemonade",
    category,
    price: 55,
    code: "L",
  });
  assert.equal(
    (await view()).orders.find((o) => o.id === id).lines[0].price,
    40,
  );
  await run("status", { id, status: "Voided", reason: "Wrong order" }, mgr);
  assert.equal((await view()).ingredients[0].stock, 2000);
  const expense = await run("expense", {
    category: "Rent",
    description: "Lease",
    amount: 900,
    method: "Bank",
  });
  await run(
    "archive_expense",
    { id: expense, reason: "Incorrect amount" },
    mgr,
  );
  await assert.rejects(run("approve_expense", { id: expense }));
  const audit = (await view()).audit;
  assert.ok(
    audit.some((row) => row.reason === "Missed punch" && row.actor === mgr),
  );
  assert.ok(
    audit.some(
      (row) => row.before_value?.price === 40 && row.after_value?.price === 55,
    ),
  );
  assert.equal((await view(cashier)).audit, undefined);
  for (const status of ["Pending review", "Reconciled", "Closed"])
    await run("closing", { status, day: date });
  await assert.rejects(
    run(
      "closing",
      { day: date, status: "Pending review", reason: "Count" },
      mgr,
    ),
  );
  await run("closing", {
    day: date,
    status: "Pending review",
    reason: "Count",
  });
  assert.ok(
    (await view()).audit.some(
      (row) => row.before_value?.status === "Closed" && row.reason === "Count",
    ),
  );
});
