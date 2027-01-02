import { useState } from "react";
import { TodayTeam } from "./Staffing";
import { ShiftRequests } from "./ShiftRequests";
import {
  ArrowDownRight,
  ArrowUpRight,
  ArrowRight,
  PhilippinePeso,
  ShoppingBag,
  TrendingUp,
  Wallet,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import {
  AreaChart,
  Area,
  ResponsiveContainer,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import {
  useShop,
  day,
  date,
  offset,
  time,
  money,
  num,
  sum,
  groups,
  go,
  name,
  valid,
  type Row,
} from "./lib";
import { Empty, Table, Tag, Totals, Modal } from "./ui";
function View({ page }: { page: string }) {
  return (
    <button className="view" onClick={() => go(page)}>
      View all <ArrowRight size={15} />
    </button>
  );
}
const colors = ["#da2116", "#ffbd1b", "#f27f28"];
export default function Dashboard() {
  const { db, inRange, lo, hi } = useShop(),
    { summary: s, previous: p } = db;
  const [metric, compare] = useState("Previous period");
  const [period, select] = useState(
      lo === hi ? "Last 7 days" : "Selected range",
    ),
    [detail, show] = useState("");
  const all = db.orders.filter(valid),
    orders = all.filter((o) => inRange(o.created_at));
  const items = orders.flatMap((o) => o.lines),
    products = groups(
      items,
      (l) => l.name,
      (l) => l.qty,
    );
  const days = Math.round((Date.parse(hi) - Date.parse(lo)) / 86400000) + 1;
  const hourly = period === "Hourly",
    length = hourly ? 24 : period === "Last 7 days" ? 7 : Math.min(366, days);
  const points = Array.from({ length }, (_, i) => {
    const d = offset(hi, hourly ? 0 : i - length + 1),
      prev = offset(d, hourly ? 1 * -1 : -length);
    if (!hourly) {
      const data = db.daily.find((r) => r.d === d),
        before = db.daily.find((r) => r.d === prev);
      return {
        label: date(d, { month: "short", day: "numeric" }),
        gross: data?.gross || 0,
        expenses: data?.expenses || 0,
        orders: data?.orders || 0,
        operating: data?.operating || 0,
        previous: before?.gross || 0,
      };
    }
    const match = (t: string, x: string) =>
      day(t) === x && (!hourly || (new Date(t).getUTCHours() + 8) % 24 === i);
    const rows = all.filter((o) => match(o.created_at, d)),
      gross = sum(rows, (o) => o.gross + o.fee);
    const expenses = sum(
      db.expenses.filter((e) => e.approved && match(e.approved, d)),
      (e) => e.amount,
    );
    return {
      label: hourly
        ? (i % 12 || 12) + (i >= 12 ? " PM" : " AM")
        : date(d, { month: "short", day: "numeric" }),
      gross,
      expenses,
      orders: rows.length,
      operating:
        gross - expenses - sum(rows, (o) => o.cogs + o.discount + o.refunded),
      previous: sum(
        all.filter((o) => match(o.created_at, prev)),
        (o) => o.gross + o.fee,
      ),
    };
  });
  const payments = ["Cash", "GCash", ...(s.maya ? ["Maya"] : [])].map(
    (n, i) => ({
      name: n,
      value: s[n.toLowerCase()],
      color: colors[i],
    }),
  );
  const collected = sum(payments, (x) => x.value);
  const low = db.ingredients.filter((x) => x.active && x.stock <= x.minimum);
  const cards = [
    ["Gross sales", "gross", PhilippinePeso, "#ce1a12"],
    ["Total orders", "orders", ShoppingBag, "#e89b08"],
    ["Net profit", "operating", TrendingUp, "#109567"],
    ["Total expenses", "expenses", Wallet, "#fb712e"],
  ] as const;
  const overview = (
    <Totals
      values={{
        gross_sales: s.gross,
        discounts: s.discounts,
        refunds: s.refunds,
        net_sales: s.net,
        cost_of_goods_sold: s.cogs,
        gross_profit: s.profit,
        expenses: s.expenses,
        waste: s.loss,
        operating_profit: s.operating,
        orders: String(s.orders),
        products_sold: String(s.units),
        unpaid_orders: String(s.unpaid),
        outstanding: s.outstanding,
        cash: s.cash,
        GCash: s.gcash,
        ...(s.maya ? { Maya: s.maya } : {}),
        inventory_value: sum(db.ingredients, (i) => i.stock * i.cost),
        low_stock: String(low.length),
      }}
    />
  );
  return (
    <>
      <TodayTeam />
      {!!db.pendingLeave && (
        <section className="panel row flex-wrap gap-2 mb-4">
          <h2>
            Pending leave requests <Tag>{db.pendingLeave}</Tag>
          </h2>
          <View page="Leave Requests" />
        </section>
      )}
      <ShiftRequests dashboard />
      <div className="stats">
        {cards.map(([title, key, Icon, color]) => {
          const delta = p[key]
              ? ((s[key] - p[key]) * 100) / Math.abs(p[key])
              : 0,
            bad = key === "expenses" ? delta > 0 : delta < 0;
          return (
            <button
              key={key}
              className="panel stat"
              onClick={() => show(title)}
            >
              <div>
                <span style={{ color, background: color + "14" }}>
                  <Icon />
                </span>
                {title}
              </div>
              <strong>{key === "orders" ? s[key] : money(s[key])}</strong>
              <small>
                <b className={bad ? "bad" : "good"}>
                  {delta < 0 ? <ArrowDownRight /> : <ArrowUpRight />}
                  {Math.abs(delta).toFixed(1)}%
                </b>
                {days === 1 && lo === day() ? "vs yesterday" : "vs previous"}
              </small>
              <div className="spark">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={points}>
                    <defs>
                      <linearGradient id={key} x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset="0%"
                          stopColor={color}
                          stopOpacity={0.23}
                        />
                        <stop offset="100%" stopColor={color} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <YAxis hide domain={["dataMin", "dataMax"]} />
                    <Area
                      type="monotone"
                      dataKey={key}
                      stroke={color}
                      strokeWidth={2}
                      fill={"url(#" + key + ")"}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </button>
          );
        })}
      </div>
      <div className="dashGrid">
        <section className="panel trend">
          <div className="row">
            <h2>Sales overview</h2>
            <label className="period">
              <select
                aria-label="Sales period"
                value={period}
                onChange={(e) => select(e.target.value)}
              >
                {["Last 7 days", "Hourly", "Selected range"].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
              <ChevronDown size={14} />
            </label>
          </div>
          <div className="legend">
            <span>
              <i />
              Gross sales
            </span>
            <span>
              <i />
              <select
                className="legendChoice"
                aria-label="Compare sales with"
                value={metric}
                onChange={(e) => compare(e.target.value)}
              >
                <option>Previous period</option>
                <option>Expenses</option>
                <option>Net profit</option>
              </select>
            </span>
          </div>
          <div className="plot">
            <ResponsiveContainer>
              <AreaChart
                data={points}
                margin={{ top: 10, right: 19, left: 0, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#ed3323" stopOpacity={0.2} />
                    <stop offset="1" stopColor="#ed3323" stopOpacity={0.005} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  vertical={false}
                  strokeDasharray="4 4"
                  stroke="var(--line)"
                />
                <XAxis
                  dataKey="label"
                  axisLine={false}
                  tickLine={false}
                  tickMargin={12}
                  minTickGap={12}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  width="auto"
                  tickMargin={6}
                  tickFormatter={(v) =>
                    "₱" +
                    Number(v).toLocaleString("en", {
                      notation: "compact",
                      maximumFractionDigits: 1,
                    })
                  }
                />
                <Tooltip
                  contentStyle={{
                    background: "var(--card)",
                    border: "1px solid var(--line)",
                    borderRadius: 10,
                  }}
                  formatter={(v) => money(Number(v))}
                />
                <Area
                  isAnimationActive={false}
                  type="monotone"
                  dataKey={
                    metric === "Expenses"
                      ? "expenses"
                      : metric === "Net profit"
                        ? "operating"
                        : "previous"
                  }
                  name={metric}
                  fill="none"
                  stroke="#f3ac11"
                  strokeWidth={2.3}
                  strokeDasharray="6 5"
                />
                <Area
                  isAnimationActive={false}
                  type="monotone"
                  dataKey="gross"
                  name="Gross sales"
                  fill="url(#rev)"
                  stroke="#da2519"
                  strokeWidth={3}
                  dot={{ r: 3.6, strokeWidth: 2, fill: "var(--card)" }}
                  activeDot={{ r: 5 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>
        <section className="panel sellers">
          <div className="row">
            <h2>Top selling products</h2>
            <View page="Sales Reports" />
          </div>
          {products.slice(0, 5).map((p, i) => (
            <div className="dishRow" key={i}>
              <img
                className="thumb"
                alt=""
                src={
                  db.products.find((x) => x.name === p.name)?.image ||
                  db.settings.logo
                }
              />
              <div>
                <strong>{p.name}</strong>
                <small>{p.value} sold</small>
              </div>
              <b>
                {money(
                  sum(
                    items.filter((l) => l.name === p.name),
                    (l) => l.qty * l.price - l.discount,
                  ),
                )}
              </b>
            </div>
          ))}
          {!products.length && <Empty text="No sales in this period" />}
        </section>
        <section className="panel recent">
          <div className="row">
            <h2>Recent orders</h2>
            <View page="Orders" />
          </div>
          <Table
            compact
            rows={orders.slice(0, 6)}
            cols={{
              Order: (o) => <strong>#{o.number}</strong>,
              Time: (o) => time(o.created_at),
              Type: (o) => o.kind,
              Amount: (o) => money(o.total),
              Status: (o) => <Tag>{o.status}</Tag>,
            }}
            select={() => go("Orders")}
          />
        </section>
        <section className="panel">
          <h2>Payment methods</h2>
          {collected ? (
            <div className="donut">
              <div>
                <ResponsiveContainer>
                  <PieChart>
                    <Pie
                      isAnimationActive={false}
                      data={payments}
                      dataKey="value"
                      innerRadius="72%"
                      outerRadius="98%"
                      strokeWidth={0}
                      paddingAngle={3}
                      cornerRadius={4}
                      startAngle={90}
                      endAngle={-270}
                    >
                      {payments.map((x) => (
                        <Cell key={x.name} fill={x.color} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v) => money(Number(v))} />
                  </PieChart>
                </ResponsiveContainer>
                <div>
                  <small>Collected</small>
                  <strong>{money(collected)}</strong>
                </div>
              </div>
              <div>
                {payments.map((x) => (
                  <div className="payRow" key={x.name}>
                    <i style={{ background: x.color }} />
                    {x.name}
                    <b>{Math.round((x.value / collected) * 100)}%</b>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <Empty text="No collections" />
          )}
        </section>
        <section className="panel">
          <div className="row">
            <h2>Business summary</h2>
            <View page="Profit & Loss" />
          </div>
          {overview}
        </section>
        <section className="panel">
          <h2>Operations</h2>
          {[
            ["Low stock", low.length, "Inventory"],
            [
              "Expiring soon",
              db.ingredients.filter(
                (i) => i.expiry && i.expiry <= offset(hi, +db.settings.expiry),
              ).length,
              "Inventory",
            ],
            [
              "Kitchen queue",
              orders.filter((o) => o.status !== "Completed").length,
              "Kitchen Display",
            ],
            [
              "Open shifts",
              db.shifts.filter((x) => !x.closed).length,
              "Cashier Shifts",
            ],
            [
              "Daily closing",
              db.closings.find((c) => c.day === hi)?.status || "Open",
              "Daily Sales Closing",
            ],
          ].map(([n, v, l]) => (
            <button
              key={n}
              className="row w-full pair"
              onClick={() => go(String(l))}
            >
              {n}
              <span className="flex gap-2 items-center">
                {v}
                <ChevronRight size={14} />
              </span>
            </button>
          ))}
          <h3>Sales by employee</h3>
          {groups(
            orders,
            (x) => name(db.staff, x.actor),
            (x) => x.total,
          ).map((x) => (
            <div className="row pair" key={x.name}>
              {x.name}
              <strong>{money(x.value)}</strong>
            </div>
          ))}
        </section>
      </div>
      {detail && (
        <Modal title={detail + " · " + date(hi)} close={() => show("")}>
          {overview}
        </Modal>
      )}
    </>
  );
}
