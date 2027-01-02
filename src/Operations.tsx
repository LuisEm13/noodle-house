import { useState, useEffect, useRef } from "react";
import {
  Minus,
  Plus,
  Pause,
  Printer,
  Trash2,
  SlidersHorizontal,
  Clock3,
  ShoppingBag,
  UserRound,
  X,
} from "lucide-react";
import {
  useShop,
  go,
  time,
  when,
  day,
  date,
  money,
  sum,
  name,
  orderCustomer,
  uploadProof,
  lines,
  paymentStatus,
  error,
  valid,
  type Row,
} from "./lib";
import {
  B,
  Link,
  Modal,
  Fields,
  SearchBox,
  Tag,
  Table,
  Empty,
  useForms,
  pairs,
  type Field,
} from "./ui";
import "./orders.css";
import { PhotoCapture, ProofViewer } from "./PhotoCapture";
export const customerFields: Field[] = [
  ["name", "Full name"],
  ["contact", "Phone", "tel", true],
  ["email", "Email", "email", true],
  ["address", "Address", "textarea", true],
  ["notes", "Notes", "textarea", true],
];
export function Payment({
  amount,
  close,
  save,
  allowUnpaid = false,
}: {
  amount: number;
  close: () => void;
  save: (p: Row[]) => Promise<void>;
  allowUnpaid?: boolean;
}) {
  const { db, busy } = useShop(),
    [p, set] = useState<Row[]>(() => [
      { rowId: crypto.randomUUID(), method: db.settings.methods[0], amount },
    ]),
    [saving, setSaving] = useState(false);
  const uploads = useRef(new WeakMap<Blob, string>());
  const rest = +(amount - sum(p, (j) => j.amount)).toFixed(2);
  const active = db.shifts.some((s) => s.actor === db.me.id && !s.closed),
    needShift = p.some((x) => x.method === "Cash") && !active;
  const blocked =
    busy ||
    saving ||
    needShift ||
    rest < 0 ||
    p.some(
      (x) =>
        (x.method !== "Cash" && (!x.verified || !x.reference?.trim())) ||
        (x.method === "GCash" && !x.photo),
    );
  async function submit() {
    if (blocked) return;
    setSaving(true);
    try {
      const payments: Row[] = [];
      for (const { rowId, photo, ...payment } of p) {
        if (payment.method === "GCash") {
          // Reuse the original path for a retry after an interrupted checkout.
          const path =
            uploads.current.get(photo) ??
            (await uploadProof(db.me.id, photo));
          uploads.current.set(photo, path);
          payment.proof = path;
        }
        payments.push(payment);
      }
      await save(payments);
    } catch (e) {
      error(e);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal
      title="Collect payment"
      close={() => {
        if (!saving && !busy) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <fieldset disabled={saving || busy} className="min-w-0">
          <div className="row">
            <span>Amount due</span>
            <h2>{money(amount)}</h2>
          </div>
          {p.map((j, i) => {
            const cash = j.method === "Cash";
            return (
              <div key={j.rowId} className="paymentBlock">
                <Fields
                  fields={[
                    ["method", "Method", db.settings.methods],
                    ["amount", "Apply to order (₱)", "number", false, 0.01],
                    ...((cash
                      ? [
                          [
                            "tendered",
                            "Cash received (₱)",
                            "number",
                            false,
                            +j.amount,
                          ],
                        ]
                      : [
                          ["reference", "Wallet reference"],
                          ["verified", "Verified in wallet", "check"],
                        ]) as Field[]),
                  ]}
                  v={j}
                  set={(v) =>
                    set(
                      p.map((x, a) =>
                        a !== i
                          ? x
                          : v.method !== j.method
                            ? {
                                rowId: j.rowId,
                                method: v.method,
                                amount: j.amount,
                              }
                            : v.reference !== j.reference ||
                                v.amount !== j.amount
                              ? { ...v, verified: false }
                              : v,
                      ),
                    )
                  }
                />
                {j.method === "GCash" && (
                  <PhotoCapture
                    photo={j.photo}
                    setPhoto={(photo) =>
                      set((rows) =>
                        rows.map((row) =>
                          row.rowId === j.rowId && row.method === "GCash"
                            ? { ...row, photo }
                            : row,
                        ),
                      )
                    }
                  />
                )}
                {cash && (
                  <div className="row py-3">
                    Change{" "}
                    <strong>
                      {money(Math.max(0, (j.tendered || 0) - j.amount))}
                    </strong>
                  </div>
                )}
                {p.length > 1 && (
                  <Link onClick={() => set(p.filter((_, a) => a !== i))}>
                    Remove method
                  </Link>
                )}
              </div>
            );
          })}
          {rest > 0 && (
            <B
              type="button"
              variant="outline"
              onClick={() =>
                set([
                  ...p,
                  {
                    rowId: crypto.randomUUID(),
                    method:
                      db.settings.methods.find(
                        (m: string) => m !== p[0].method,
                      ) || db.settings.methods[0],
                    amount: rest,
                  },
                ])
              }
            >
              <Plus />
              Split payment
            </B>
          )}
          {needShift && (
            <p className="bad">
              Cash requires an open shift.{" "}
              <a className="underline" href="#Cashier Shifts">
                Open shift
              </a>
            </p>
          )}
          <div className="row pair">
            {rest < 0 ? "Overpayment" : "Remaining balance"}
            <strong>{money(Math.abs(rest))}</strong>
          </div>
          <footer>
            {allowUnpaid && (
              <B
                type="button"
                variant="outline"
                onClick={() => save([]).catch(error)}
                disabled={busy}
              >
                Send unpaid
              </B>
            )}
            <B disabled={blocked}>
              {saving
                ? "Saving…"
                : rest > 0
                  ? "Record partial payment"
                  : "Confirm payment"}
            </B>
          </footer>
        </fieldset>
      </form>
    </Modal>
  );
}
function Receipt({ o, close }: { o: Row; close: () => void }) {
  const { db } = useShop(),
    s = db.settings;
  const [width, pick] = useState(s.width);
  return (
    <Modal title="Receipt" close={close}>
      <div className="receipt" style={{ width: width + "mm" }}>
        <img src={s.logo} alt={s.name} />
        <div className="text-center">
          {[s.address, s.contact, s.header].filter(Boolean).map((t, i) => (
            <div key={i}>{t}</div>
          ))}
        </div>
        <hr />
        {o.number} · {o.kind}
        {(o.customer || o.details.name) && (
          <div>{orderCustomer(db.customers, o)}</div>
        )}
        <br />
        {date(o.created_at)} {time(o.created_at)}
        <br />
        {name(db.staff, o.actor)}
        <hr />
        {o.lines.map((l: Row) => (
          <div key={l.id}>
            <div className="row">
              <span>
                {l.qty} × {l.name}
              </span>
              {money(l.price * l.qty)}
            </div>
            {l.note}
          </div>
        ))}
        <hr />
        {pairs({
          subtotal: money(o.gross),
          discount: money(o.discount),
          delivery: money(o.fee),
          tax: money(o.tax),
          total: money(o.total),
        })}
        {o.payments?.map((x: Row) => (
          <div key={x.id}>
            {x.number} · {x.method} · {money(x.portion)}
            {x.method === "Cash" && (
              <div>
                Received {money(x.tendered)} · Change{" "}
                {money(x.tendered - x.amount)}
              </div>
            )}
          </div>
        ))}
        <hr />
        Balance {money(o.due)} · Refunds {money(o.refunded)}
        <br />
        {paymentStatus(o)}
        <p>{s.footer}</p>
      </div>
      <footer>
        <select
          aria-label="Paper size"
          style={{ width: 107 }}
          value={width}
          onChange={(e) => pick(e.target.value)}
        >
          <option value="58">58 mm</option>
          <option value="80">80 mm</option>
        </select>
        <B onClick={() => window.print()}>
          <Printer />
          Print receipt
        </B>
      </footer>
    </Modal>
  );
}
function fresh() {
  return {
    lines: [],
    kind: "Takeout",
    details: {},
    customer: "",
    token: crypto.randomUUID(),
  };
}
function POS() {
  const { db, run, busy } = useShop(),
    [q, search] = useState(""),
    [category, filter] = useState("All"),
    [modal, show] = useState(""),
    [edit, customize] = useState(-1);
  const key = "cart-" + db.me.id;
  const [cart, set] = useState<Row>(
    () => JSON.parse(sessionStorage.getItem(key) || "null") || fresh(),
  );
  const patch = (v: Row) => {
    const next = { ...cart, ...v };
    set(next);
    sessionStorage.setItem(key, JSON.stringify(next));
  };
  const reset = () => {
    set(fresh());
    sessionStorage.removeItem(key);
    show("");
  };
  const items: Row[] = cart.lines,
    held = db.orders.filter((o) => o.status === "Held" && o.actor === db.me.id);
  const customerName =
    cart.details.name ??
    db.customers.find((c) => c.id === cart.customer)?.name ??
    "";
  const changeCustomer = (value: string) => {
    const details = { ...cart.details, name: value };
    // Editing a previously linked draft turns it into a named walk-in.
    if (cart.customer) {
      delete details.contact;
      delete details.address;
    }
    patch({ customer: "", details });
  };
  const product = (id: string) => db.products.find((p) => p.id === id);
  const update = (i: number, v: Row) =>
    patch({
      lines: items
        .map((x, a) => (i === a ? { ...x, ...v } : x))
        .filter((x) => x.qty > 0),
    });
  const add = (p: Row) => {
    const i = items.findIndex(
      (x) => x.product === p.id && !x.note && !x.discount && !x.extras?.length,
    );
    if (i >= 0) update(i, { qty: items[i].qty + 1 });
    else
      patch({
        lines: [
          ...items,
          {
            name: p.name,
            product: p.id,
            price: p.price,
            qty: 1,
            discount: 0,
            extras: [],
          },
        ],
      });
  };
  const save = async (payments: Row[], hold = false) => {
    const details = {
      name: customerName.trim(),
      note: cart.details.note,
      ...(cart.kind === "Delivery" && {
        contact: cart.details.contact,
        address: cart.details.address,
        fee: cart.details.fee,
      }),
    };
    const id = await run(
      { ...cart, details, op: hold ? "hold" : "sale", payments },
      hold ? "Order held" : "Order sent to kitchen",
    );
    reset();
    if (!hold) show(id);
  };
  const gross = sum(items, (l) => l.price * l.qty),
    discount = sum(items, (l) => l.discount),
    fee = cart.kind === "Delivery" ? Number(cart.details.fee || 0) : 0,
    tax = +(((gross - discount) * db.settings.tax) / 100).toFixed(2);
  const total = +(gross - discount + fee + tax).toFixed(2);
  const menu = db.products.filter(
    (p) =>
      p.active &&
      p.enabled &&
      (category === "All" || p.category === category) &&
      (p.name + " " + p.code).toLowerCase().includes(q.toLowerCase()),
  );
  const receipt = db.orders.find((o) => o.id === modal),
    selected = items[edit];
  return (
    <div className="pos">
      <section>
        <div className="row">
          <SearchBox
            value={q}
            set={search}
            placeholder="Search by product or code"
          />
          <B variant="outline" onClick={() => show("held")}>
            <Pause />
            Held ({held.length})
          </B>
        </div>
        <div className="chips">
          {[
            ["All", "All items"],
            ...db.categories.filter((c) => c.active).map((c) => [c.id, c.name]),
          ].map(([id, n]) => (
            <button
              key={id}
              className={category === id ? "selected" : ""}
              onClick={() => filter(id)}
            >
              {n}
            </button>
          ))}
        </div>
        <div className="menuGrid">
          {menu.map((p) => (
            <button
              className="panel product"
              key={p.id}
              onClick={() => add(p)}
              disabled={!p.available || !p.servings}
            >
              <img src={p.image || db.settings.logo} alt="" />
              <strong>{p.name}</strong>
              <div className="row">
                <div>
                  <b>{money(p.price)}</b>
                  <small>
                    {p.available && p.servings
                      ? p.servings + " left"
                      : "Unavailable"}
                  </small>
                </div>
                <Plus />
              </div>
            </button>
          ))}
        </div>
        {!menu.length && <Empty text="No matching products" />}
      </section>
      <form
        className="panel cart"
        onSubmit={(e) => {
          e.preventDefault();
          show("pay");
        }}
      >
        <div className="row">
          <h2>Current order</h2>
          <B
            type="button"
            size="icon"
            aria-label="Clear order"
            variant="ghost"
            disabled={!items.length}
            onClick={() => show("clear")}
          >
            <Trash2 />
          </B>
        </div>
        <small>Draft · {cart.token.slice(0, 8)}</small>
        <div className="chips">
          {["Dine-in", "Takeout", "Delivery"].map((kind) => (
            <button
              type="button"
              key={kind}
              onClick={() => patch({ kind })}
              className={kind === cart.kind ? "selected" : ""}
            >
              {kind}
            </button>
          ))}
        </div>
        <div className="customerInput">
          <UserRound size={17} />
          <input
            aria-label="Customer name"
            autoComplete="off"
            placeholder={
              cart.kind === "Delivery"
                ? "Customer name for delivery"
                : "Customer name (optional)"
            }
            required={cart.kind === "Delivery"}
            value={customerName}
            onChange={(e) => changeCustomer(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
          />
          {customerName && (
            <button
              type="button"
              className="clearCustomer"
              aria-label="Clear customer"
              onClick={() => changeCustomer("")}
            >
              <X size={16} />
            </button>
          )}
        </div>
        {cart.kind === "Delivery" && (
          <Fields
            v={cart.details}
            set={(details) => patch({ details })}
            fields={[
              ["contact", "Contact"],
              ["address", "Delivery address", "textarea"],
              ["fee", "Delivery fee", "number"],
            ]}
          />
        )}
        {!items.length && (
          <div className="empty">
            <ShoppingBag className="mx-auto mb-3" />
            Choose a menu item to start
          </div>
        )}
        {items.map((l, i) => (
          <div className="cartLine" key={i}>
            <div className="row">
              <strong>{l.name}</strong>
              {money(l.qty * l.price - l.discount)}
            </div>
            <small>
              {[l.note, ...(l.extras || [])].filter(Boolean).join(" · ")}
            </small>
            <div className="row">
              <div className="flex items-center gap-2">
                <B
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Decrease"
                  onClick={() => update(i, { qty: l.qty - 1 })}
                >
                  <Minus />
                </B>
                {l.qty}
                <B
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Increase"
                  onClick={() => update(i, { qty: l.qty + 1 })}
                >
                  <Plus />
                </B>
              </div>
              <B
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => customize(i)}
              >
                <SlidersHorizontal />
                Customize
              </B>
            </div>
          </div>
        ))}
        <input
          placeholder="Order instructions"
          value={cart.details.note || ""}
          onChange={(e) =>
            patch({ details: { ...cart.details, note: e.target.value } })
          }
        />
        <hr />
        {pairs({
          subtotal: money(gross),
          discount: money(discount),
          ...(fee ? { delivery: money(fee) } : {}),
          ...(tax ? { tax: money(tax) } : {}),
        })}
        <div className="row">
          <h2>Total</h2>
          <h2>{money(total)}</h2>
        </div>
        <footer>
          <B
            type="button"
            variant="outline"
            disabled={!items.length || busy}
            onClick={() => save([], true).catch(error)}
          >
            Hold
          </B>
          <B className="flex-1" disabled={!items.length || busy || total <= 0}>
            Checkout {money(total)}
          </B>
        </footer>
      </form>
      {items.length > 0 && (
        <B
          className="mobileCart"
          onClick={() =>
            document
              .querySelector(".cart")
              ?.scrollIntoView({ behavior: "smooth" })
          }
        >
          View order · {money(total)}
        </B>
      )}
      {modal === "clear" && (
        <Modal title="Clear current order?" close={() => show("")}>
          <footer>
            <B onClick={reset}>Clear draft</B>
          </footer>
        </Modal>
      )}
      {modal === "held" && (
        <Modal title="Held orders" close={() => show("")}>
          {items.length ? (
            <p>Hold or clear your draft before resuming an order.</p>
          ) : held.length ? (
            held.map((o) => (
              <div key={o.id} className="row pair">
                <span>
                  {o.number} · {orderCustomer(db.customers, o)} · {lines(o)}
                </span>
                <B
                  onClick={() => {
                    patch({
                      resume: o.id,
                      lines: o.lines.map(
                        ({
                          name,
                          product,
                          price,
                          qty,
                          note,
                          extras,
                          discount,
                        }: Row) => ({
                          name,
                          product,
                          price,
                          qty,
                          note,
                          extras,
                          discount,
                        }),
                      ),
                      details: o.details,
                      customer: o.customer || "",
                      kind: o.kind,
                    });
                    show("");
                  }}
                >
                  Resume
                </B>
              </div>
            ))
          ) : (
            <Empty />
          )}
        </Modal>
      )}
      {modal === "pay" && (
        <Payment
          allowUnpaid
          amount={total}
          save={save}
          close={() => show("")}
        />
      )}
      {receipt && <Receipt o={receipt} close={() => show("")} />}
      {selected && (
        <Modal title={selected.name} close={() => customize(-1)}>
          <Fields
            v={selected}
            set={(v) => update(edit, v)}
            fields={[
              ["note", "Instructions", "textarea", true],
              ["discount", "Line discount (₱)", "number"],
            ]}
          />
          {product(selected.product)?.options?.map((n: string) => (
            <label key={n} className="check">
              <input
                type="checkbox"
                checked={selected.extras.includes(n)}
                onChange={(e) =>
                  update(edit, {
                    extras: e.target.checked
                      ? [...selected.extras, n]
                      : selected.extras.filter((x: string) => x !== n),
                  })
                }
              />
              {n}
            </label>
          ))}
          <h3>Add to order</h3>
          <div className="chips">
            {db.products
              .filter(
                (p) =>
                  p.active && p.enabled && p.available && p.servings && p.addon,
              )
              .map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    add(p);
                    customize(-1);
                  }}
                >
                  {p.name} +{money(p.price)}
                </button>
              ))}
          </div>
          <footer>
            <B onClick={() => customize(-1)}>Done</B>
          </footer>
        </Modal>
      )}
    </div>
  );
}
const next: Row = {
  Pending: "Confirmed",
  Confirmed: "Preparing",
  Preparing: "Ready",
  Ready: "Completed",
};
function Kitchen() {
  const { db, run, inRange, busy } = useShop(),
    [filter, set] = useState("Active"),
    [now, tick] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  const rows = db.orders
    .filter((o) =>
      filter === "Active"
        ? next[o.status]
        : o.status === filter &&
          (filter !== "Completed" || inRange(o.created_at)),
    )
    .reverse();
  return (
    <>
      <div className="chips">
        {["Active", "Confirmed", "Preparing", "Ready", "Completed"].map((s) => (
          <button
            key={s}
            className={s === filter ? "selected" : ""}
            onClick={() => set(s)}
          >
            {s === "Confirmed" ? "New orders" : s}
          </button>
        ))}
      </div>
      <div className="gridAuto">
        {rows.map((o) => {
          const minutes = Math.max(
            0,
            Math.floor((now - Date.parse(o.created_at)) / 60000),
          );
          return (
            <section key={o.id} className="panel ticket">
              <div className="row">
                <h2>#{o.number}</h2>
                <Tag>{o.status}</Tag>
              </div>
              <div className="row my-3">
                {o.kind}
                <span
                  className={
                    "flex items-center gap-1 " + (minutes > 10 ? "bad" : "")
                  }
                >
                  <Clock3 size={16} />
                  {time(o.created_at)} {next[o.status] && "· " + minutes + "m"}
                </span>
              </div>
              <hr />
              {o.lines.map((l: Row) => (
                <div key={l.id}>
                  <strong>
                    {l.qty} × {l.name}
                  </strong>
                  <p>
                    {[l.note, ...(l.extras || [])].filter(Boolean).join(" · ")}
                  </p>
                </div>
              ))}
              <p>{o.details.note}</p>
              {next[o.status] && (
                <B
                  className="w-full"
                  disabled={busy}
                  onClick={() =>
                    run({
                      op: "status",
                      id: o.id,
                      status: next[o.status],
                    }).catch(error)
                  }
                >
                  {o.status === "Confirmed"
                    ? "Start preparing"
                    : "Mark " + next[o.status].toLowerCase()}
                </B>
              )}
            </section>
          );
        })}
      </div>
      {!rows.length && <Empty text="No tickets in this queue" />}
    </>
  );
}
export function OrderList({ rows }: { rows: Row[] }) {
  const { db, manage, run, page } = useShop(),
    tx = page === "Transactions";
  const [id, set] = useState(""),
    [mode, show] = useState(""),
    [filters, filter] = useState<Row>({});
  const { open, confirm, form } = useForms();
  const o = db.orders.find((r) => r.id === id);
  const who = (r: Row) => name(db.staff, r.actor);
  const filtersBy: Record<string, (r: Row) => string> = {
    Cashier: who,
    Status: (r) => r.status,
    Payment: paymentStatus,
    Method: (r) => r.payments?.map((x: Row) => x.method).join(" + ") || "None",
  };
  const filtered = rows.filter((r) =>
    Object.entries(filtersBy).every(
      ([k, f]) => !filters[k] || filters[k] === f(r),
    ),
  );
  return (
    <>
      <Table
        rows={filtered}
        cols={{
          ...(tx
            ? {
                Transaction: (r: Row) =>
                  r.payments?.map((p: Row) => p.number).join(", ") || "Pending",
              }
            : {}),
          Order: (r) => r.number,
          Time: (r) => when(r.created_at),
          Customer: (r) => orderCustomer(db.customers, r),
          Total: (r) => money(r.total),
          Payment: (r) => <Tag>{paymentStatus(r)}</Tag>,
          Status: (r) => <Tag>{r.status}</Tag>,
          Cashier: who,
          Type: (r) => r.kind,
          Items: lines,
          Method: filtersBy.Method,
          Subtotal: (r) => money(r.gross),
          Discount: (r) => money(r.discount),
          Due: (r) => money(r.due),
          ...(manage
            ? {
                COGS: (r: Row) => money(r.cogs),
                Profit: (r: Row) =>
                  money(r.gross + r.fee - r.discount - r.refunded - r.cogs),
              }
            : {}),
        }}
        select={(r) => set(r.id)}
        actions={(r) => <Link onClick={() => set(r.id)}>Details</Link>}
      >
        {Object.entries(filtersBy).map(([k, f]) => (
          <select
            key={k}
            aria-label={k}
            value={filters[k] || ""}
            onChange={(e) => filter({ ...filters, [k]: e.target.value })}
          >
            <option value="">{k}</option>
            {[...new Set(rows.map(f))].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        ))}
      </Table>
      {o && !mode && !form && (
        <Modal title={o.number} close={() => set("")}>
          <div className="row">
            {o.kind} · {who(o)}
            <Tag>{o.status}</Tag>
          </div>
          <p>
            {[
              orderCustomer(db.customers, o),
              ...(o.kind === "Delivery"
                ? [o.details.contact, o.details.address]
                : []),
              o.details.note,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {o.lines.map((l: Row) => (
            <div key={l.id} className="row pair">
              <div>
                {l.qty} × {l.name}
                <small className="block">
                  {[l.note, ...(l.extras || [])].filter(Boolean).join(" · ")}
                </small>
              </div>
              {money(l.qty * l.price - l.discount)}
            </div>
          ))}
          {pairs({
            total: money(o.total),
            received: money(o.paid),
            refunded: money(o.refunded),
            balance: money(o.due),
          })}
          {o.payments?.map((x: Row) => {
            const remaining = x.portion - sum(x.refunds, (r) => r.amount);
            return (
              <div key={x.id} className="pair">
                <div className="row">
                  <span>
                    {x.number} · {x.method} · {money(x.portion)}
                    <small className="block">
                      {when(x.created_at)} {x.reference}
                    </small>
                    {x.refunds?.map((z: Row) => (
                      <small className="block" key={z.id}>
                        −{money(z.amount)} · {z.reason}
                      </small>
                    ))}
                  </span>
                  {manage && o.status === "Completed" && remaining > 0 && (
                    <Link
                      onClick={() =>
                        open({
                          title: "Record refund",
                          op: "refund",
                          initial: { id: x.allocation, amount: remaining },
                          info: (
                            <p>
                              Confirm funds have been returned via {x.method}{" "}
                              before recording the refund.
                            </p>
                          ),
                          fields: [
                            ["amount", "Amount", "number"],
                            ["reason", "Reason", "textarea"],
                          ],
                          submit: "Confirm refund",
                        })
                      }
                    >
                      Refund
                    </Link>
                  )}
                </div>
                {x.proof && (manage || x.actor === db.me.id) && (
                  <ProofViewer path={x.proof} />
                )}
              </div>
            );
          })}
          <h3>Order history</h3>
          {o.history?.map((h: Row) => (
            <p key={h.id}>
              {when(h.created_at)} · {h.status} {h.reason} ·{" "}
              {name(db.staff, h.actor)}
            </p>
          ))}
          <footer>
            {(manage || o.status === "Held") &&
              (next[o.status] || o.status === "Held") && (
                <B
                  variant="danger"
                  onClick={() =>
                    confirm(
                      "Cancel " + o.number + "?",
                      "status",
                      {
                        id,
                        status: o.status === "Held" ? "Voided" : "Cancelled",
                      },
                      true,
                      <p>
                        Return any collected funds first. Prepared food will be
                        marked as waste.
                      </p>,
                    )
                  }
                >
                  Cancel order
                </B>
              )}
            {manage && o.status === "Confirmed" && (
              <B
                variant="outline"
                onClick={() =>
                  confirm(
                    "Void sale and reverse payments?",
                    "status",
                    { id, status: "Voided" },
                    true,
                  )
                }
              >
                Void
              </B>
            )}
            {valid(o) && (
              <B variant="outline" onClick={() => show("receipt")}>
                Receipt
              </B>
            )}
            {o.due > 0 && <B onClick={() => show("pay")}>Collect</B>}
            {next[o.status] && (manage || o.status === "Ready") && (
              <B
                onClick={() =>
                  run({ op: "status", status: next[o.status], id }).catch(error)
                }
              >
                Mark {next[o.status]}
              </B>
            )}
          </footer>
        </Modal>
      )}
      {o && mode === "pay" && (
        <Payment
          amount={o.due}
          close={() => show("")}
          save={async (payments) => {
            await run({ op: "pay", orders: [id], payments });
            show("receipt");
          }}
        />
      )}
      {o && mode === "receipt" && <Receipt o={o} close={() => show("")} />}
      {form}
    </>
  );
}
export default function Operations() {
  const { db, page, inRange } = useShop();
  if (page === "Point of Sale") return <POS />;
  if (page === "Kitchen Display") return <Kitchen />;
  return (
    <OrderList
      rows={db.orders.filter(
        (o) =>
          inRange(o.created_at) ||
          o.payments?.some((p: Row) => inRange(p.created_at)) ||
          o.due > 0,
      )}
    />
  );
}
