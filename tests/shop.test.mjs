import test from "node:test";
import assert from "node:assert/strict";
import { setup, user, read, call, proofFile } from "../local/database.mjs";
import sharp from "sharp";
import { randomUUID } from "node:crypto";
test("Noodle House operating day", async (t) => {
  const db = await setup();
  t.after(() => db.close());
  const [o, m, c, k] = await Promise.all(
    ["Owner", "Manager", "cashier@demo.local", "kitchen@demo.local"].map((r) =>
      user(db, r),
    ),
  );
  const run = (op, p = {}, actor = o, key) =>
    call(db, actor, { op, ...p }, null, null, key);
  const view = (actor = o) => call(db, actor);
  const date = (await db.query("select nh.day()::text d")).rows[0].d;
  const denied = async (promise) => assert.rejects(promise);
  let product, ingredient, customer, order, shift;
  const sale = (qty = 1, payments = [], more = {}) => ({
    kind: "Takeout",
    lines: [{ product, price: 65, qty, note: "No chili" }],
    customer,
    payments,
    ...more,
  });
  const cash = (amount) => ({ amount, method: "Cash" });
  const status = (id, status, actor = k) =>
    run("status", { id, status, reason: "Test" }, actor);
  const complete = async (id) => {
    for (const s of ["Preparing", "Ready", "Completed"]) await status(id, s);
  };
  await t.test("A • database permissions and role projections", async () => {
    assert.equal((await view(k)).products, undefined);
    assert.equal((await view(c)).summary, undefined);
    await denied(run("settings", {}, m));
    await denied(run("sale", {}, k));
    await denied(run("stock", {}, c));
    await denied(
      db.transaction(async (tx) => {
        await tx.exec("set local role authenticated;select * from nh.staff");
      }),
    );
    await run("employee", {
      id: k,
      email: "kitchen@demo.local",
      name: "Leo",
      role: "Staff",
      active: false,
    });
    await denied(view(k));
    await run("employee", {
      id: k,
      email: "kitchen@demo.local",
      name: "Leo",
      role: "Staff",
      active: true,
    });
  });
  await run("roster", {
    date,
    kind: "Regular",
    start: "08:00",
    end: "17:00",
    staff: [c, k],
  });
  await db.exec(read("supabase/sample-menu.sql"));
  await t.test("B • menu cost and recipe", async () => {
    const data = await view();
    const p = data.products.find((p) => p.code === "NH102");
    ingredient = data.ingredients.find((i) => i.name === "Fresh Noodles").id;
    product = await run(
      "product",
      {
        name: "Test bowl",
        code: "TEST",
        price: 65,
        category: p.category,
        image: "/dish-1.webp",
        recipe: data.recipe.filter((l) => l.product === p.id),
      },
      m,
    );
    const bowl = (await view()).products.find((p) => p.id === product);
    assert.equal(bowl.cost, 30.025);
    assert.equal(bowl.packaging, 2.5);
    assert.equal((await view(c)).products[0].cost, undefined);
  });
  await t.test(
    "C • delivery, weighted cost, duplicate receipt and supplier payment",
    async () => {
      const supplier = await run("supplier", { name: "Supplier" });
      for (const i of (await view()).ingredients)
        await run(
          "stock",
          { ingredient: i.id, kind: "In", qty: 1000, reason: "Count" },
          m,
        );
      const id = await run(
        "purchase",
        {
          supplier,
          number: "PO-1",
          items: [{ ingredient, unit: "kg", qty: 1, cost: 115 }],
        },
        m,
      );
      const stock = async () =>
        (await view()).ingredients.find((i) => i.id === ingredient);
      assert.equal((await stock()).stock, 1000);
      await run("receive", { id });
      await denied(run("receive", { id }));
      assert.equal((await stock()).cost, 0.1);
      await run("pay_supplier", { id, amount: 115, method: "Bank" });
      await denied(run("pay_supplier", { id, amount: 1, method: "Bank" }));
    },
  );
  await t.test(
    "D • shift gate, cash change, wallet checks, request retry",
    async () => {
      customer = await run("customer", { name: "Test Customer" }, c);
      await denied(run("sale", sale(2, [cash(100)]), c));
      shift = await run("open", { terminal: "Cart", opening: 500 }, c);
      const photo = (
        await sharp({
          create: { width: 128, height: 96, channels: 3, background: "blue" },
        })
          .jpeg()
          .toBuffer()
      ).toString("base64");
      const wallet = {
        amount: 30,
        method: "GCash",
        reference: "123",
        verified: true,
      };
      const proof = await proofFile(db, c, { photo });
      const foreign = await proofFile(db, o, { photo });
      assert.equal(await proofFile(db, c, { path: proof }), photo);
      assert.equal(await proofFile(db, m, { path: proof }), photo);
      await denied(proofFile(db, k, { path: proof }));
      await denied(proofFile(db, await user(db, "Trainee"), { photo }));
      await denied(proofFile(db, c, { path: foreign }));
      await denied(proofFile(db, c, { photo: "bad-data" }));
      for (const path of [undefined, "", randomUUID() + ".jpg", foreign]) {
        await assert.rejects(
          run("sale", sale(2, [cash(100), { ...wallet, proof: path }]), c),
          /proof photo/,
        );
      }
      await assert.rejects(
        run("sale", sale(2, [{ ...wallet, proof, verified: false }]), c),
        /Verify the wallet/,
      );
      assert.equal((await view()).summary.cash, 0);
      await denied(
        run(
          "sale",
          sale(2, [{ amount: 130, method: "GCash", reference: "123" }]),
          c,
        ),
      );
      const key = randomUUID(),
        payload = sale(
          2,
          [
            { ...cash(100), tendered: 200 },
            { ...wallet, proof },
          ],
          { token: randomUUID() },
        );
      order = await run("sale", payload, c, key);
      assert.equal(
        (await view()).orders
          .find((r) => r.id === order)
          .payments.find((p) => p.method === "GCash").proof,
        proof,
      );
      await denied(
        run("sale", sale(2, [{ ...wallet, reference: "different", proof }]), c),
      );
      assert.equal(await run("sale", payload, c, key), order);
      await denied(run("sale", { ...payload, payments: [cash(130)] }, c));
      await denied(run("sale", { ...payload, token: randomUUID() }, c));
      assert.equal((await view()).summary.cash, 100);
    },
  );
  await t.test("E • kitchen flow and confidential fields", async () => {
    const card = (
      await call(db, k, null, date, date, undefined, "Kitchen Display")
    ).orders[0];
    assert.equal(card.lines[0].price, undefined);
    assert.equal(card.lines[0].note, "No chili");
    assert.equal(card.total, undefined);
    assert.equal(card.payments, null);
    await complete(order);
    assert.equal((await view(k)).orders[0].history.length, 4);
  });
  await t.test(
    "F • exact consumption, insufficient stock, cancellation, waste and reservations",
    async () => {
      const stock = async () =>
        (await view()).ingredients.find((i) => i.id === ingredient).stock;
      assert.equal(await stock(), 1700);
      assert.equal(
        (await view()).movements.filter((i) => i.reason === "Sale").length,
        7,
      );
      await denied(status(order, "Preparing"));
      await denied(run("sale", sale(20), c));
      const voided = await run("sale", sale(), c);
      await status(voided, "Cancelled", m);
      assert.equal(await stock(), 1700);
      const spoiled = await run("sale", sale(), c);
      await status(spoiled, "Preparing");
      await status(spoiled, "Cancelled", m);
      assert.equal(await stock(), 1550);
      await run("settings", { stage: "Preparing" });
      const attempts = await Promise.allSettled([
        run("sale", sale(8), c),
        run("sale", sale(8), c),
      ]);
      assert.equal(attempts.filter((x) => x.status === "fulfilled").length, 1);
      assert.equal(await stock(), 1550);
      await status(
        attempts.find((x) => x.status === "fulfilled").value,
        "Cancelled",
        m,
      );
    },
  );
  await t.test("G • unpaid and partial collections across orders", async () => {
    const orders = [
      await run("sale", sale(1, [cash(20)]), c),
      await run("sale", sale(), c),
    ];
    assert.equal((await view()).summary.outstanding, 110);
    await assert.rejects(
      run(
        "pay",
        {
          orders,
          payments: [
            {
              method: "GCash",
              verified: true,
              reference: "missing",
              amount: 110,
            },
          ],
        },
        c,
      ),
      /proof photo/,
    );
    await run("pay", { orders, payments: [cash(110)] }, c);
    await denied(run("pay", { orders, payments: [cash(1)] }, c));
    for (const id of orders) await complete(id);
    assert.equal((await view()).summary.outstanding, 0);
  });
  await t.test(
    "H • attendance, shift variance and drawer movements",
    async () => {
      await run("clock_in", {}, c);
      await denied(run("clock_in", {}, c));
      await run("clock_out", {}, c);
      await run("drawer", {
        id: shift,
        amount: 50,
        kind: "Drawer in",
        reason: "Float",
      });
      const other = await run("open", { terminal: "Back", opening: 100 });
      const id = await run("expense", {
        category: "Gas",
        description: "Gas",
        amount: 30,
        method: "Cash",
        drawer: true,
      });
      await run("approve_expense", { id });
      await denied(run("approve_expense", { id }));
      const allocation = (await view()).orders
        .find((z) => z.id === order)
        .payments.find((p) => p.method === "Cash").allocation;
      await denied(
        run("refund", { id: allocation, amount: 5, reason: "Service" }, c),
      );
      await run("refund", { id: allocation, amount: 5, reason: "Service" });
      await run("close", { id: other, actual: 65 });
      await run("close", { id: shift, actual: 779 }, c);
      const s = (await view()).shifts.find((z) => z.id === shift);
      assert.equal(s.expected, 780);
      assert.equal(s.variance, -1);
    },
  );
  await t.test(
    "I • historical costs, inventory losses and cash flow",
    async () => {
      const id = await run("waste", { ingredient, qty: 10, reason: "Spill" });
      await run("approve_waste", { id });
      await denied(run("approve_waste", { id }));
      await run("capital", {
        kind: "Initial capital",
        contributor: "Owner",
        method: "Bank",
        reason: "Float",
        amount: 500,
      });
      const z = (await view()).summary;
      assert.equal((await view()).daily[0].sales, 255);
      assert.equal(z.net, 255);
      assert.equal(z.cash_flow, 610);
      assert.equal(z.cogs, 129.1);
      assert.equal(z.loss, 33.28);
      assert.equal(z.operating, 62.62);
    },
  );
  await t.test("J • Z reading and locked daily snapshot", async () => {
    await denied(run("closing", { day: date, status: "Closed" }, m));
    for (const status of ["Pending review", "Reconciled", "Closed"])
      await run("closing", { day: date, status }, m);
    assert.equal((await view()).closings[0].snapshot.summary.net, 255);
    await denied(run("closing", { day: date, status: "Closed" }));
    await denied(run("sale", sale(), c));
  });
});
