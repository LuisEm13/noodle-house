import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  useShop,
  units,
  methods,
  attachment,
  error,
  money,
  num,
  day,
  when,
  offset,
  name,
  sum,
  valid,
  type Row,
} from "./lib";
import {
  B,
  Fields,
  Table,
  Modal,
  Add,
  Link,
  Totals,
  Tag,
  opts,
  useForms,
  pairs,
  type Field,
} from "./ui";
import { OrderList, Payment, customerFields } from "./Operations";
const stockKinds = [
  "Ingredients",
  "Raw materials",
  "Packaging",
  "Supplies",
  "Drinks",
  "Consumables",
];
const expenseKinds = [
  "Rent",
  "Electricity",
  "Water",
  "Employee Salary",
  "Transportation",
  "Maintenance",
  "Gas",
  "Internet",
  "Cleaning Supplies",
  "Marketing",
  "Packaging",
  "Other Operating Expenses",
];
const lossKinds = [
  "Expired ingredients",
  "Damaged products",
  "Overcooked noodles",
  "Spilled ingredients",
  "Incorrect orders",
  "Employee meals",
  "Food preparation loss",
  "Other",
];
const docs: Field = ["attachment", "Attach invoice or receipt", "file", true];
function Doc({ r }: { r: Row }) {
  return r.attachment ? (
    <Link onClick={() => attachment(r.attachment).catch(error)}>File</Link>
  ) : null;
}
function Lines({
  v,
  set,
  purchase = false,
}: {
  v: Row;
  set: (r: Row) => void;
  purchase?: boolean;
}) {
  const { db } = useShop(),
    key = purchase ? "items" : "recipe",
    rows: Row[] = v[key] || [];
  const ingredient = (id: string) => db.ingredients.find((i) => i.id === id);
  const update = (a: Row[]) => set({ ...v, [key]: a });
  const total = sum(rows, (l) => {
    const i = ingredient(l.ingredient);
    if (purchase) return l.qty * l.cost;
    return !i || l.optional
      ? 0
      : l.qty *
          i.cost *
          (i.unit === l.unit ? 1 : ["kg", "L"].includes(l.unit) ? 1000 : 0.001);
  });
  return (
    <>
      <h3>{purchase ? "Purchase items" : "Recipe per serving"}</h3>
      {rows.map((r, i) => (
        <div className="row mb-4" key={i}>
          <div className="flex-1">
            <Fields
              v={r}
              set={(x) =>
                update(
                  rows.map((l, j) =>
                    j === i
                      ? {
                          ...x,
                          unit:
                            x.ingredient !== r.ingredient
                              ? ingredient(x.ingredient)?.unit
                              : x.unit,
                        }
                      : l,
                  ),
                )
              }
              fields={[
                ["ingredient", "Ingredient", opts(db.ingredients)],
                ["qty", "Quantity", "number", false, 0.000001],
                ["unit", "Unit", units],
                ...((purchase
                  ? [
                      ["cost", "Cost per selected unit (₱)", "number"],
                      ["expiry", "Expiry date", "date", true],
                    ]
                  : [["optional", "Optional", "check"]]) as Field[]),
              ]}
            />
          </div>
          <B
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Remove ingredient"
            onClick={() => update(rows.filter((_, j) => i !== j))}
          >
            <Trash2 />
          </B>
        </div>
      ))}
      <B
        type="button"
        variant="outline"
        onClick={() => update([...rows, { qty: 1 }])}
      >
        <Plus />
        Add ingredient
      </B>
      <Totals
        values={
          purchase
            ? { total }
            : {
                cost: total,
                profit: (v.price || 0) - total,
                margin: (v.price ? num(100 * (1 - total / v.price)) : 0) + "%",
              }
        }
      />
    </>
  );
}
export default function Manage() {
  const { db, page, manage, run, inRange, hi, lo } = useShop(),
    { open, form, confirm } = useForms();
  const [focus, show] = useState(""),
    [pay, collect] = useState<string[]>([]),
    [filter, by] = useState(""),
    [history, log] = useState<Row | null>(null);
  const who = (r: Row) => name(db.staff, r.actor);
  const add = (title: string, fn: (r?: Row) => void) => (
    <div className="actions">
      <Add onClick={() => fn()}>{title}</Add>
    </div>
  );
  const edit = (op: string, r: Row, fn: (a: Row) => void) => (
    <>
      <Link onClick={() => fn(r)}>Edit</Link>
      <Link
        onClick={() =>
          confirm((r.active ? "Archive " : "Restore ") + r.name + "?", op, {
            ...r.data,
            id: r.id,
            ...(r.data ? { name: r.name } : r),
            active: !r.active,
          })
        }
      >
        {r.active ? "Archive" : "Restore"}
      </Link>
    </>
  );
  const active = (r: Row) => <Tag>{r.active ? "Active" : "Archived"}</Tag>;
  const item = (r: Row) => name(db.ingredients, r.ingredient),
    unit = (r: Row) => db.ingredients.find((i) => i.id === r.ingredient)?.unit;
  const movement: Field[] = [
    ["ingredient", "Ingredient", opts(db.ingredients)],
    ["qty", "Quantity", "number"],
    ["unit", "Unit", units],
  ];
  const adjust = (r?: Row) =>
    open({
      title: "Stock adjustment",
      op: "stock",
      initial: { ingredient: r?.id, unit: r?.unit, kind: "In" },
      fields: [
        ...movement,
        ["kind", "Action", ["In", "Out", "Count"]],
        ["reason", "Reason", "textarea"],
      ],
    });
  const stock = (r: Row) =>
    !r.active
      ? "Archived"
      : r.stock <= 0
        ? "Out of stock"
        : r.stock <= r.minimum
          ? "Low stock"
          : "Sufficient";
  const expires = (r: Row) =>
    r.expiry && r.expiry <= offset(day(), +db.settings.expiry);
  let content;
  if (page === "Categories") {
    const category = (r?: Row) =>
      open({
        title: r ? "Edit category" : "New category",
        fields: [["name", "Category name"]],
        initial: r,
        op: "category",
      });
    content = (
      <>
        {add("Add category", category)}
        <Table
          rows={db.categories}
          cols={{
            Name: (r) => r.name,
            Products: (r) =>
              db.products.filter((x) => x.category === r.id).length,
            Status: active,
          }}
          actions={(r) => edit("category", r, category)}
        />
      </>
    );
  } else if (["Products", "Recipes & Costing"].includes(page)) {
    const product = (r?: Row) =>
      open({
        title: r ? "Edit product & recipe" : "New product",
        op: "product",
        fields: [
          ["name", "Product name"],
          ["code", "Product code"],
          ["category", "Category", opts(db.categories)],
          ["price", "Selling price (₱)", "number", false, 0.01],
          ["description", "Description", "textarea", true],
          ["image", "Product image", "image", true],
          ["available", "Available for sale", "check"],
          ["addon", "Offer as add-on", "check"],
        ],
        initial: r
          ? {
              ...r,
              recipe: db.recipe
                .filter((x) => x.product === r.id)
                .map((x) => ({ ...x, unit: unit(x) })),
            }
          : { available: true, recipe: [{ qty: 1 }] },
        extra: (v, set) => <Lines v={v} set={set} />,
      });
    content = (
      <>
        {add("Add product", product)}
        <Table
          rows={db.products}
          cols={{
            Photo: (r) => (
              <img className="thumb" src={r.image || db.settings.logo} />
            ),
            Product: (r) => r.name,
            Price: (r) => money(r.price),
            Cost: (r) => money(r.cost),
            Profit: (r) => money(r.price - r.cost),
            Margin: (r) => num((1 - r.cost / r.price) * 100) + "%",
            Servings: (r) => r.servings,
            Status: (r) => (
              <Tag>
                {!r.active
                  ? "Archived"
                  : !r.available || !r.enabled
                    ? "Disabled"
                    : r.servings
                      ? "Available"
                      : "Out of stock"}
              </Tag>
            ),
            Ingredients: (r) => money(r.cost - r.packaging),
            Packaging: (r) => money(r.packaging),
            Code: (r) => r.code,
            Category: (r) => r.category_name,
          }}
          actions={(r) => (
            <>
              {edit("product", r, product)}
              <Link onClick={() => log(r)}>History</Link>
            </>
          )}
        />
        {history && (
          <Modal
            wide
            title={history.name + " · " + lo + " – " + hi}
            close={() => log(null)}
          >
            <Table
              rows={db.audit.filter(
                (a) =>
                  (a.entity === "products" && a.record_id === history.id) ||
                  (a.entity === "recipe" &&
                    (a.before_value || a.after_value)?.product === history.id),
              )}
              cols={{
                Date: (r) => when(r.created_at),
                Employee: (r) => r.employee,
                Action: (r) => r.action,
                Ingredient: (r) => item(r.after_value || r.before_value),
                Before: (r) => r.before_value?.price ?? r.before_value?.qty,
                After: (r) => r.after_value?.price ?? r.after_value?.qty,
              }}
            />
          </Modal>
        )}
      </>
    );
  } else if (page === "Inventory") {
    const ingredient = (r?: Row) =>
      open({
        title: r ? "Edit inventory item" : "New inventory item",
        op: "ingredient",
        initial: r || { minimum: 0 },
        fields: [
          ["name", "Item name"],
          ["category", "Category", stockKinds],
          ["unit", "Stock unit", r ? [r.unit] : units],
          ["cost", "Cost per unit", "number"],
          ["minimum", "Minimum stock", "number"],
          ["expiry", "Expiration", "date", true],
          ["supplier", "Supplier", opts(db.suppliers), true],
        ],
        info: (
          <p>
            Use stock adjustments for a physical count. Receiving a purchase
            recalculates the weighted average cost.
          </p>
        ),
      });
    content = (
      <>
        <Totals
          values={{
            inventory_value: sum(db.ingredients, (i) => i.stock * i.cost),
            low_stock: String(
              db.ingredients.filter((i) => stock(i) === "Low stock").length,
            ),
            out_of_stock: String(
              db.ingredients.filter((i) => stock(i) === "Out of stock").length,
            ),
            expiring: String(db.ingredients.filter(expires).length),
          }}
        />
        <div className="actions">
          <Add onClick={() => ingredient()}>Add item</Add>
          <B variant="outline" onClick={() => adjust()}>
            Adjust stock
          </B>
        </div>
        <Table
          rows={db.ingredients.filter(
            (i) =>
              !filter ||
              (filter === "Expiring" ? expires(i) : stock(i) === filter),
          )}
          cols={{
            Item: (r) => r.name,
            Stock: (r) => num(r.stock) + " " + r.unit,
            Reserved: (r) => num(r.reserved),
            Minimum: (r) => r.minimum,
            Status: (r) => <Tag>{stock(r)}</Tag>,
            Cost: (r) => money(r.cost),
            Value: (r) => money(r.stock * r.cost),
            Expiry: (r) => (
              <span className={expires(r) ? "bad" : ""}>{r.expiry || "—"}</span>
            ),
            Category: (r) => r.category,
            Supplier: (r) => name(db.suppliers, r.supplier),
            Updated: (r) => when(r.updated_at),
            ID: (r) => r.id,
          }}
          actions={(r) => (
            <>
              <Link onClick={() => adjust(r)}>Stock</Link>
              {edit("ingredient", r, ingredient)}
            </>
          )}
        >
          <select
            aria-label="Stock status"
            onChange={(e) => by(e.target.value)}
          >
            <option value="">All stock</option>
            {[
              "Sufficient",
              "Low stock",
              "Out of stock",
              "Expiring",
              "Archived",
            ].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Table>
      </>
    );
  } else if (page === "Stock Movements") {
    content = (
      <>
        {add("Adjust stock", adjust)}
        <Table
          rows={db.movements}
          cols={{
            Time: (r) => when(r.created_at),
            Item: item,
            Quantity: (r) => num(r.qty) + " " + unit(r),
            Reason: (r) => r.reason,
            Value: (r) => money(r.qty * r.cost),
            Employee: who,
          }}
        />
      </>
    );
  } else if (page === "Waste & Spoilage") {
    content = (
      <>
        {add("Record waste", () =>
          open({
            title: "Record waste",
            op: "waste",
            fields: [...movement, ["reason", "Reason", lossKinds]],
          }),
        )}
        <Table
          rows={db.waste}
          cols={{
            Time: (r) => when(r.created_at),
            Item: item,
            Quantity: (r) => num(r.qty) + " " + unit(r),
            Loss: (r) => money(r.qty * r.cost),
            Reason: (r) => r.reason,
            Employee: who,
            Approver: (r) => name(db.staff, r.approved_by),
            Status: (r) => <Tag>{r.approved ? "Approved" : "Pending"}</Tag>,
          }}
          actions={(r) =>
            !r.approved && (
              <Link
                onClick={() =>
                  confirm("Approve loss and deduct stock?", "approve_waste", {
                    id: r.id,
                  })
                }
              >
                Approve
              </Link>
            )
          }
        />
      </>
    );
  } else if (["Customers", "Suppliers"].includes(page)) {
    const supplier = page === "Suppliers",
      op = supplier ? "supplier" : "customer",
      people = supplier ? db.suppliers : db.customers;
    const person = (r?: Row) =>
      open({
        op,
        title: (r ? "Edit " : "Add ") + op,
        initial: r && { ...r.data, id: r.id, name: r.name, active: r.active },
        fields: supplier
          ? [
              ["name", "Supplier name"],
              ["person", "Contact person"],
              ["products", "Products supplied", "text", true],
              ...customerFields.slice(1),
            ]
          : customerFields,
      });
    const orders = (r: Row) =>
        db.orders.filter((o) => o.customer === r.id && valid(o)),
      selected = people.find((c) => c.id === focus),
      bills = selected ? orders(selected) : [];
    content = (
      <>
        {add("Add " + op, person)}
        <Table
          rows={people}
          cols={{
            Name: (r) => r.name,
            Phone: (r) => r.data.contact,
            Email: (r) => r.data.email,
            ...(supplier
              ? {
                  Contact: (r: Row) => r.data.person,
                  Supplies: (r: Row) => r.data.products,
                }
              : {
                  Orders: (r: Row) => r.stats?.orders ?? orders(r).length,
                  Purchases: (r: Row) =>
                    money(
                      r.stats?.purchases ??
                        sum(orders(r), (x) => x.total - x.refunded),
                    ),
                  Outstanding: (r: Row) =>
                    money(r.stats?.outstanding ?? sum(orders(r), (x) => x.due)),
                  Last: (r: Row) =>
                    when(r.stats?.last ?? orders(r)[0]?.created_at),
                }),
            Status: active,
            Registered: (r) => day(r.created_at),
          }}
          actions={(r) => (
            <>
              {!supplier && <Link onClick={() => show(r.id)}>Orders</Link>}
              {manage && edit(op, r, person)}
            </>
          )}
        />
        {selected && (
          <section className="stack mt-5">
            <div className="row">
              <h2>{selected.name}</h2>
              <Link onClick={() => show("")}>Close</Link>
            </div>
            {bills.some((o) => o.due > 0) && (
              <B
                onClick={() =>
                  collect(bills.filter((x) => x.due > 0).map((x) => x.id))
                }
              >
                Collect across open orders · {money(sum(bills, (o) => o.due))}
              </B>
            )}
            <OrderList rows={bills} />
          </section>
        )}
        {pay.length > 0 && (
          <Payment
            amount={sum(bills, (o) => o.due)}
            close={() => collect([])}
            save={async (payments) => {
              await run({ op: "pay", orders: pay, payments });
              collect([]);
            }}
          />
        )}
      </>
    );
  } else if (page === "Purchases") {
    const cost = (r: Row) => +sum(r.items, (l) => l.qty * l.cost).toFixed(2);
    content = (
      <>
        {add("New purchase", () =>
          open({
            title: "Purchase order",
            op: "purchase",
            fields: [
              ["number", "PO number"],
              ["supplier", "Supplier", opts(db.suppliers)],
              docs,
            ],
            initial: { items: [{ qty: 1 }] },
            extra: (v, set) => <Lines purchase v={v} set={set} />,
          }),
        )}
        <Table
          rows={db.purchases.filter(
            (r) =>
              inRange(r.created_at) ||
              r.status === "Pending" ||
              (r.status !== "Cancelled" && cost(r) > r.paid),
          )}
          cols={{
            Order: (r) => r.number,
            Date: (r) => day(r.created_at),
            Supplier: (r) => name(db.suppliers, r.supplier),
            Total: (r) => money(cost(r)),
            Paid: (r) => money(r.paid),
            Balance: (r) =>
              money(r.status === "Cancelled" ? 0 : cost(r) - r.paid),
            Delivery: (r) => <Tag>{r.status}</Tag>,
            Items: (r) =>
              r.items
                .map((l: Row) => item(l) + " × " + num(l.qty) + " " + unit(l))
                .join(", "),
          }}
          actions={(r) => (
            <>
              <Doc r={r} />
              <Link onClick={() => log(r)}>View</Link>
              {r.status === "Pending" && (
                <>
                  <Link
                    onClick={() =>
                      confirm("Receive all items into stock?", "receive", {
                        id: r.id,
                      })
                    }
                  >
                    Receive
                  </Link>
                  {!r.paid && (
                    <Link
                      onClick={() =>
                        confirm(
                          "Cancel purchase?",
                          "cancel_purchase",
                          { id: r.id },
                          true,
                        )
                      }
                    >
                      Cancel
                    </Link>
                  )}
                </>
              )}
              {r.status !== "Cancelled" && cost(r) > r.paid && (
                <Link
                  onClick={() =>
                    open({
                      title: "Supplier payment",
                      op: "pay_supplier",
                      initial: {
                        id: r.id,
                        amount: +(cost(r) - r.paid).toFixed(2),
                      },
                      fields: [
                        ["amount", "Amount", "number"],
                        ["method", "Method", methods],
                      ],
                    })
                  }
                >
                  Pay
                </Link>
              )}
            </>
          )}
        />
        {history && (
          <Modal wide title={history.number} close={() => log(null)}>
            <h2>{name(db.suppliers, history.supplier)}</h2>
            <Table
              rows={history.items}
              cols={{
                Item: item,
                Quantity: (r) => r.qty + " " + unit(r),
                Cost: (r) => money(r.cost),
                Total: (r) => money(r.cost * r.qty),
              }}
            />
          </Modal>
        )}
      </>
    );
  } else if (page === "Expenses") {
    const expense = (r?: Row) =>
      open({
        op: "expense",
        title: r?.id ? "Edit expense" : "Record expense",
        initial: r || { method: "Cash", recurrence: "Once" },
        fields: [
          ["category", "Category", expenseKinds],
          ["description", "Description"],
          ["amount", "Amount", "number", false, 0.01],
          ["method", "Payment method", methods],
          [
            "recurrence",
            "Repeat reminder",
            ["Once", "Daily", "Weekly", "Monthly"],
          ],
          ["drawer", "Paid from my drawer", "check"],
          docs,
        ],
      });
    content = (
      <>
        {add("New expense", expense)}
        <Totals
          values={{
            approved: db.summary.expenses,
            pending: sum(
              db.expenses.filter((x) => x.status === "Pending"),
              (x) => x.amount,
            ),
          }}
        />
        <Table
          rows={db.expenses.filter(
            (x) =>
              inRange(x.created_at) ||
              x.status === "Pending" ||
              (x.recurrence && x.recurrence !== "Once"),
          )}
          cols={{
            Date: (r) => day(r.created_at),
            Category: (r) => r.category,
            Description: (r) => r.description,
            Amount: (r) => money(r.amount),
            Method: (r) => r.method,
            Repeat: (r) => r.recurrence,
            Status: (r) => <Tag>{r.status}</Tag>,
            Employee: who,
          }}
          actions={(r) => (
            <>
              <Doc r={r} />
              {r.status === "Pending" ? (
                <>
                  <Link onClick={() => expense(r)}>Edit</Link>
                  <Link
                    onClick={() =>
                      confirm(
                        "Post expense of " + money(r.amount) + "?",
                        "approve_expense",
                        { id: r.id },
                      )
                    }
                  >
                    Approve
                  </Link>
                  <Link
                    onClick={() =>
                      confirm(
                        "Archive expense?",
                        "archive_expense",
                        { id: r.id },
                        true,
                      )
                    }
                  >
                    Archive
                  </Link>
                </>
              ) : (
                r.recurrence &&
                r.recurrence !== "Once" && (
                  <Link
                    onClick={() =>
                      expense({ ...r, id: undefined, attachment: "" })
                    }
                  >
                    Repeat
                  </Link>
                )
              )}
            </>
          )}
        />
      </>
    );
  } else {
    const kinds = [
      "Initial capital",
      "Additional capital",
      "Personal contribution",
      "Partner contribution",
      "Withdrawal",
      "Reimbursement",
      "Loan",
    ];
    content = (
      <>
        <Totals
          values={Object.fromEntries(
            [...methods, ...(db.closing.balances?.Maya ? ["Maya"] : [])].map(
              (m) => [m, db.closing.balances?.[m] || 0],
            ),
          )}
        />
        {add("Record funds", () =>
          open({
            op: "capital",
            title: "Capital movement",
            fields: [
              ["kind", "Type", kinds],
              ["contributor", "Contributor"],
              ["amount", "Amount", "number"],
              ["method", "Account", methods],
              ["share", "Profit share (%)", "number", true],
              ["reason", "Purpose", "textarea"],
            ],
          }),
        )}
        <Table
          rows={db.funds.filter((f) => kinds.includes(f.kind))}
          cols={{
            Time: (r) => when(r.created_at),
            Type: (r) => r.kind,
            Contributor: (r) => r.contributor,
            Amount: (r) => money(r.amount),
            Account: (r) => r.method,
            Purpose: (r) => r.reason,
            Share: (r) => r.share,
          }}
        />
      </>
    );
  }
  return (
    <>
      {content}
      {form}
    </>
  );
}
