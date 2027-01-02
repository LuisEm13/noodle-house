import { useState } from "react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  CartesianGrid,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  useShop,
  day,
  date,
  offset,
  money,
  num,
  sum,
  groups,
  orderCustomer,
  valid,
  csv,
  when,
  name,
  label,
  type Row,
} from "./lib";
import {
  B,
  Table,
  Link,
  Modal,
  Tag,
  Totals,
  useForms,
  type Columns,
} from "./ui";
import { hours, late, overtime } from "./Staffing";
const raw = ["orders", "completed", "unpaid", "units", "cancelled"];
const pnl = (s: Row) => ({
  gross_sales: s.gross,
  discounts: s.discounts,
  refunds: s.refunds,
  net_sales: s.net,
  COGS: s.cogs,
  gross_profit: s.profit,
  expenses: s.expenses,
  waste: s.loss,
  operating_profit: s.operating,
  gross_margin: s.gross_margin + "%",
  operating_margin: s.margin + "%",
  cash_flow: s.cash_flow,
});
function Closing() {
  const { db, hi, owner } = useShop(),
    { form, confirm } = useForms();
  const record = db.closings.find((c) => c.day === hi),
    status = record?.status || "Open";
  const {
    shifts,
    summary: s,
    balances,
  } = status === "Closed" ? record!.snapshot : db.closing;
  const next: Row = {
    Open: "Pending review",
    "Pending review": "Reconciled",
    Reconciled: "Closed",
    Closed: "Pending review",
  };
  const drawers = {
    opening: sum(shifts, (x) => x.opening),
    cash_in: sum(shifts, (x) => x.cash_in),
    cash_out: sum(shifts, (x) => x.cash_out),
    expected: sum(shifts, (x) => x.expected),
    actual: sum(shifts, (x) => x.actual),
    variance: sum(shifts, (x) => x.variance),
  };
  const submit = (target: string) =>
    confirm(
      status === "Closed"
        ? "Reopen closed day?"
        : "Set closing to " + target + "?",
      "closing",
      { status: target, day: hi },
      status === "Closed",
    );
  return (
    <>
      <div className="actions">
        <h2>
          Z reading · {hi} <Tag>{status}</Tag>
        </h2>
        <B variant="outline" onClick={() => window.print()}>
          Print
        </B>
        <B
          variant="outline"
          onClick={() =>
            csv("Closing " + hi, [{ day: hi, status, ...s, ...drawers }])
          }
        >
          Export CSV
        </B>
        {status === "Reconciled" && (
          <B variant="outline" onClick={() => submit(status)}>
            Reconcile again
          </B>
        )}
        {(owner || status !== "Closed") && (
          <B onClick={() => submit(next[status])}>
            {status === "Closed"
              ? "Reopen"
              : status === "Open"
                ? "Start review"
                : status === "Reconciled"
                  ? "Finalize closing"
                  : "Reconcile"}
          </B>
        )}
      </div>
      <h3>Sales & collections</h3>
      <Totals
        values={{
          gross: s.gross,
          discounts: s.discounts,
          refunds: s.refunds,
          net: s.net,
          tax: s.tax,
          orders: s.orders,
          completed: s.completed,
          cancelled: s.cancelled,
          unpaid: s.unpaid,
          outstanding: s.outstanding,
          cash: s.cash,
          GCash: s.gcash,
          ...(s.maya ? { Maya: s.maya } : {}),
        }}
        raw={raw}
      />
      <h3>Outflows</h3>
      <Totals
        values={{
          expenses: s.expenses,
          salary_included: s.salary,
          supplier_payments: s.purchases,
          cash_refunds: s.cash_refunds,
        }}
      />
      <h3>Drawer reconciliation</h3>
      <Totals values={drawers} />
      <Table
        rows={shifts}
        cols={{
          Cashier: (r) => r.name,
          Opening: (r) => money(r.opening),
          Cash: (r) => money(r.cash),
          Wallets: (r) => money(r.maya + r.gcash),
          Refunds: (r) => money(r.refunds),
          Expected: (r) => money(r.expected),
          Actual: (r) => money(r.actual),
          Variance: (r) => money(r.variance),
          Status: (r) => (r.closed ? "Closed" : "Open"),
        }}
      />
      <h3>Account balances</h3>
      <Totals values={balances || {}} />
      {form}
    </>
  );
}
function Audit() {
  const { db } = useShop(),
    [current, set] = useState<Row | null>(null);
  return (
    <>
      <Table
        rows={db.audit}
        cols={{
          Time: (r) => when(r.created_at),
          Employee: (r) => r.employee,
          Action: (r) => label(r.action),
          Table: (r) => r.entity,
          Record: (r) => r.record_id,
          Reason: (r) => r.reason,
        }}
        actions={(r) => <Link onClick={() => set(r)}>Inspect</Link>}
      />
      {current && (
        <Modal title="Audit entry" wide close={() => set(null)}>
          <pre className="whitespace-pre-wrap break-all text-xs">
            {JSON.stringify(
              current,
              (k, v) =>
                typeof v === "string" && v.startsWith("data:")
                  ? "[Attachment]"
                  : v,
              2,
            )}
          </pre>
        </Modal>
      )}
    </>
  );
}
export default function Reports() {
  const { page, db, lo, hi, inRange, owner } = useShop(),
    [active, set] = useState("");
  if (page === "Daily Sales Closing") return <Closing />;
  if (["Business History", "Employee Activity"].includes(page))
    return <Audit />;
  const orders = db.orders.filter((o) => valid(o) && inRange(o.created_at)),
    items = orders.flatMap((o) => o.lines),
    payments = db.orders
      .flatMap((o) => o.payments || [])
      .filter((p) => inRange(p.created_at));
  const staff = (r: Row) => name(db.staff, r.actor),
    ing = (r: Row) => name(db.ingredients, r.ingredient);
  const reports: Record<
    string,
    { rows: Row[]; cols: Columns; money?: boolean }
  > = {};
  const group = (
    key: string,
    rows: Row[],
    by: (r: Row) => string,
    fn: (r: Row) => number,
    currency = true,
  ) => {
    reports[key] = {
      rows: groups(rows, by, fn),
      cols: {
        Group: (r) => r.name,
        [currency ? "Amount" : "Quantity"]: (r) =>
          currency ? money(r.value) : num(r.value),
      },
      money: currency,
    };
  };
  const sales = (o: Row) => o.gross + o.fee - o.discount - o.refunded,
    price = (l: Row) => l.qty * l.price - l.discount;
  const trend = () => {
    for (const unit of ["Daily", "Weekly", "Monthly", "Annual"]) {
      const bucket = (r: Row) => {
        const d = day(r.created_at);
        return unit === "Annual"
          ? d.slice(0, 4)
          : unit === "Monthly"
            ? d.slice(0, 7)
            : unit === "Weekly"
              ? offset(d, -((new Date(d).getUTCDay() + 6) % 7))
              : d;
      };
      const data = db.daily
        .filter((r) => inRange(r.d))
        .map((r) => ({ ...r, created_at: r.d }));
      group(unit, data, bucket, (x) => x.sales);
      if (page === "Profit & Loss" || page === "Financial Reports") {
        group(unit + " profit", data, bucket, (x) => x.operating);
        reports[unit + " profit"].rows.sort((a, b) =>
          a.name.localeCompare(b.name),
        );
      }
      reports[unit].rows.sort((a, b) => a.name.localeCompare(b.name));
    }
  };
  if (page === "Inventory Reports") {
    const stock = {
      Item: (r: Row) => r.name,
      Stock: (r: Row) => r.stock + " " + r.unit,
      Cost: (r: Row) => money(r.cost),
      Value: (r: Row) => money(r.cost * r.stock),
      Expiry: (r: Row) => r.expiry,
    };
    reports.Valuation = { rows: db.ingredients, cols: stock };
    reports["Low stock"] = {
      rows: db.ingredients.filter((i) => i.stock <= i.minimum),
      cols: stock,
    };
    reports.Expiring = {
      rows: db.ingredients.filter(
        (i) => i.expiry && i.expiry <= offset(hi, +db.settings.expiry),
      ),
      cols: stock,
    };
    reports.Movements = {
      rows: db.movements,
      cols: {
        Time: (r) => when(r.created_at),
        Item: ing,
        Quantity: (r) => r.qty,
        Cost: (r) => money(r.cost),
        Reason: (r) => r.reason,
      },
    };
    group(
      "Consumption",
      db.movements.filter((m) => ["Sale", "Reversal"].includes(m.reason)),
      ing,
      (r) => -r.qty,
      false,
    );
    group(
      "Waste",
      db.waste.filter((r) => r.approved && inRange(r.approved)),
      ing,
      (r) => r.qty * r.cost,
    );
    group(
      "Purchases",
      db.purchases.filter((r) => inRange(r.received)),
      (r) => name(db.suppliers, r.supplier),
      (r) => sum(r.items, (x) => x.cost * x.qty),
    );
  } else if (page === "Employee Reports") {
    group("Cashier sales", orders, staff, sales);
    group("Collections", payments, staff, (r) => r.portion);
    group("Variance", db.shifts, staff, (r) => r.variance);
    group("Work hours", db.attendance, staff, hours, false);
    group(
      "Overtime",
      db.attendance,
      staff,
      (r) => overtime(r, db.settings.hours),
      false,
    );
    reports.Attendance = {
      rows: db.attendance,
      cols: {
        Employee: staff,
        In: (r) => when(r.created_at),
        Out: (r) => when(r.finished),
        Hours: hours,
        "Late minutes": (r) => late(r, db.schedule, db.settings.late),
        "Overtime hours": (r) => overtime(r, db.settings.hours),
      },
    };
    reports.Absences = {
      rows: db.schedule.filter((s) => s.absence && inRange(s.starts)),
      cols: {
        Employee: staff,
        Date: (s) => date(s.work_day),
        Status: (s) => s.absence,
        Reason: (s) => s.absence_reason,
        Replaced: (s) => (s.retired ? "Yes" : "No"),
      },
    };
    group(
      "Activity",
      db.audit,
      (r) => r.employee || "System",
      () => 1,
      false,
    );
  } else if (["Profit & Loss", "Financial Reports"].includes(page)) {
    reports.Summary = {
      rows: Object.entries(pnl(db.summary)).map(([k, v]) => ({
        metric: label(k),
        result: v,
      })),
      cols: {
        Metric: (r) => r.metric,
        Result: (r) =>
          typeof r.result === "number" ? money(r.result) : r.result,
      },
    };
    group(
      "Expenses",
      db.expenses.filter((r) => inRange(r.approved)),
      (r) => r.category,
      (r) => r.amount,
    );
    group(
      "Outstanding",
      db.orders.filter((o) => o.due > 0),
      (r) => orderCustomer(db.customers, r),
      (r) => r.due,
    );
    group(
      "Supplier payments",
      db.funds.filter((r) => r.purchase),
      (r) => r.method,
      (r) => -r.amount,
    );
    if (owner)
      group(
        "Capital",
        db.funds.filter((r) => r.contributor),
        (r) => r.kind,
        (r) => r.amount,
      );
    trend();
  } else {
    group(
      "Best sellers",
      items,
      (l) => l.name,
      (l) => l.qty,
      false,
    );
    group(
      "Least sold",
      items,
      (l) => l.name,
      (l) => l.qty,
      false,
    );
    reports["Least sold"].rows.reverse();
    for (const p of db.products)
      if (!items.some((r) => r.product === p.id))
        reports["Least sold"].rows.unshift({ name: p.name, value: 0 });
    group("By product", items, (l) => l.name, price);
    group("By category", items, (l) => l.category, price);
    group(
      "By payment",
      payments,
      (r) => r.method,
      (r) => r.portion,
    );
    group("By cashier", orders, staff, sales);
    group("Order type", orders, (o) => o.kind, sales);
    group("By customer", orders, (o) => orderCustomer(db.customers, o), sales);
    group(
      "Peak hours",
      orders,
      (o) => date(o.created_at, { hour: "numeric" }),
      () => 1,
      false,
    );
    group(
      "Product profit",
      items,
      (l) => l.name,
      (l) => price(l) - l.cost,
    );
    reports.Margins = {
      rows: db.products,
      cols: {
        Product: (r) => r.name,
        Profit: (r) => money(r.price - r.cost),
        Margin: (r) => num((1 - r.cost / r.price) * 100) + "%",
      },
    };
    trend();
  }
  const title = active || Object.keys(reports)[0],
    report = reports[title],
    financial = ["Profit & Loss", "Financial Reports"].includes(page);
  return (
    <>
      {financial && <Totals values={pnl(db.summary)} />}
      <div className="chips">
        {Object.keys(reports).map((n) => (
          <button
            key={n}
            className={title === n ? "selected" : ""}
            onClick={() => set(n)}
          >
            {n}
          </button>
        ))}
      </div>
      {report.rows.length > 0 && report.money !== undefined && (
        <section className="panel mb-5">
          <h2>{title}</h2>
          <div className="reportPlot h-64 mt-4 text-xs">
            <ResponsiveContainer>
              <BarChart
                data={report.rows.slice(0, 20)}
                margin={{ top: 10, right: 12, bottom: 4, left: 0 }}
              >
                <CartesianGrid vertical={false} stroke="var(--line)" />
                <XAxis
                  dataKey="name"
                  axisLine={false}
                  tickLine={false}
                  minTickGap={12}
                  tickMargin={8}
                  tickFormatter={(v) =>
                    String(v).length > 20
                      ? String(v).slice(0, 19) + "…"
                      : String(v)
                  }
                />
                <YAxis
                  width="auto"
                  axisLine={false}
                  tickLine={false}
                  tickMargin={6}
                  tickFormatter={(v) =>
                    Number(v).toLocaleString("en", {
                      notation: "compact",
                      maximumFractionDigits: 2,
                    })
                  }
                />
                <Tooltip
                  formatter={(x) =>
                    report.money ? money(Number(x)) : Number(x)
                  }
                  contentStyle={{ background: "var(--card)" }}
                />
                <Bar
                  dataKey="value"
                  fill="#ce2218"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={96}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}
      <Table key={title} title={title} {...report} />
    </>
  );
}
