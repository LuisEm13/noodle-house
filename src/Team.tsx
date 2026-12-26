import { useState } from "react";
import { toast } from "sonner";
import {
  stamp,
  day,
  when,
  date,
  offset,
  time,
  name,
  money,
  num,
  roles,
  error,
  sb,
  go,
  useShop,
  saveFile,
  type Row,
} from "./lib";
import {
  B,
  Link,
  Table,
  Tag,
  Totals,
  Modal,
  Add,
  Fields,
  useForms,
  opts,
  type Field,
} from "./ui";
export function shiftValues(r: Row) {
  return {
    opening: r.opening,
    cash_sales: r.cash,
    GCash: r.gcash,
    Maya: r.maya,
    cash_in: r.cash_in,
    cash_out: r.cash_out,
    cash_refunds: r.refunds,
    transactions: String(r.transactions),
    expected: r.expected,
    actual: r.actual,
    variance: r.variance,
  };
}
export function hours(r: Row) {
  return r.finished
    ? num(
        (Date.parse(r.finished) - Date.parse(r.created_at)) / 3600000 -
          r.breaks / 60,
      )
    : 0;
}
export function late(r: Row, schedule: Row[], grace: number) {
  const shift = schedule.find(
    (s) => s.actor === r.actor && day(s.starts) === day(r.created_at),
  );
  return shift
    ? Math.max(
        0,
        Math.floor(
          (Date.parse(r.created_at) - Date.parse(shift.starts)) / 60000,
        ) - grace,
      )
    : 0;
}
function Settings() {
  const { db, run, lo, hi, busy } = useShop(),
    [v, set] = useState<Row>(db.settings);
  const section = (title: string, fields: Field[]) => (
    <div className="panel">
      <h2 className="mb-4">{title}</h2>
      <Fields fields={fields} v={v} set={set} />
    </div>
  );
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        run({ ...v, op: "settings" }).catch(error);
      }}
    >
      {section("Business profile", [
        ["name", "Restaurant name"],
        ["contact", "Contact", "text", true],
        ["address", "Business address", "textarea", true],
        ["business_hours", "Business hours", "text", true],
        ["logo", "Business logo", "image", true],
      ])}
      {section("Receipts & payments", [
        ["header", "Receipt header", "text", true],
        ["footer", "Receipt footer", "text", true],
        ["width", "Thermal paper (mm)", ["58", "80"]],
        ["tax", "Added tax (%) • 0 disables tax", "number"],
        ["prefix", "Order prefix"],
        ["payment_prefix", "Payment prefix"],
        ["max_discount", "Cashier discount limit (%)", "number"],
      ])}
      <section className="panel">
        <h2>Accepted payments</h2>
        <div className="actions mt-4">
          {["Cash", "GCash", "Maya"].map((m) => (
            <label className="check" key={m}>
              <input
                type="checkbox"
                checked={v.methods.includes(m)}
                onChange={(e) =>
                  set({
                    ...v,
                    methods: e.target.checked
                      ? [...v.methods, m]
                      : v.methods.filter((x: string) => x !== m),
                  })
                }
              />
              {m}
            </label>
          ))}
        </div>
        PHP · Asia/Manila · Weighted average inventory cost
      </section>
      {section("Inventory & attendance", [
        ["stage", "Deduct stock when", ["Confirmed", "Preparing"]],
        ["expiry", "Expiry alert (days)", "number"],
        ["hours", "Regular shift (hours)", "number"],
        ["late", "Grace period (minutes)", "number"],
      ])}
      <section className="panel">
        <h2>Access & export</h2>
        <p>
          Assign roles in Employees. Change your password from the account menu.
          The export contains sensitive business data for the loaded period.
        </p>
        <div className="actions">
          <B type="button" variant="outline" onClick={() => go("Employees")}>
            Employees
          </B>
          <B
            type="button"
            variant="outline"
            onClick={() =>
              saveFile(
                lo + " to " + hi + ".json",
                JSON.stringify(db),
                "application/json",
              )
            }
          >
            Export workspace
          </B>
        </div>
      </section>
      <B disabled={busy}>Save settings</B>
    </form>
  );
}
export default function Team() {
  const { db, run, owner, manage, page, lo, inRange } = useShop(),
    { open, confirm, form } = useForms();
  const [focus, show] = useState(""),
    [week, set] = useState(lo);
  const who = (r: Row) => name(db.staff, r.actor),
    me = db.me.id;
  if (page === "Settings") return <Settings />;
  let content;
  if (page === "Cashier Shifts") {
    const current = db.shifts.find((x) => x.actor === me && !x.closed),
      selected = db.shifts.find((s) => s.id === focus);
    const close = (s: Row) =>
      open({
        op: "close",
        title: "Close cashier shift",
        info: <Totals values={shiftValues(s)} />,
        fields: [
          ["actual", "Actual cash count (₱)", "number"],
          ["remarks", "Remarks", "textarea", true],
        ],
        initial: { id: s.id },
        submit: "Confirm closing",
        extra: (v) => (
          <Totals values={{ variance: (+v.actual || 0) - s.expected }} />
        ),
      });
    content = (
      <>
        <div className="actions">
          {current ? (
            <B onClick={() => close(current)}>Close my shift</B>
          ) : (
            <Add
              onClick={() =>
                open({
                  op: "open",
                  title: "Open cashier shift",
                  fields: [
                    ["terminal", "Terminal"],
                    ["opening", "Opening cash", "number"],
                  ],
                  initial: { terminal: "Front counter", opening: 0 },
                  submit: "Open shift",
                })
              }
            >
              Open shift
            </Add>
          )}
        </div>
        {current && <Totals values={shiftValues(current)} />}
        <Table
          rows={db.shifts}
          cols={{
            Cashier: who,
            Opened: (r) => when(r.created_at),
            Terminal: (r) => r.terminal,
            Expected: (r) => money(r.expected),
            Actual: (r) => (r.closed ? money(r.actual) : "—"),
            Variance: (r) => (r.closed ? money(r.variance) : "—"),
            Status: (r) => <Tag>{r.closed ? "Closed" : "Open"}</Tag>,
          }}
          actions={(r) => (
            <>
              <Link onClick={() => show(r.id)}>Review</Link>
              {manage && !r.closed && (
                <Link
                  onClick={() =>
                    open({
                      title: "Drawer movement",
                      op: "drawer",
                      initial: { id: r.id },
                      fields: [
                        ["kind", "Movement", ["Drawer in", "Drawer out"]],
                        ["amount", "Amount", "number"],
                        ["reason", "Reason", "textarea"],
                      ],
                    })
                  }
                >
                  Cash in / out
                </Link>
              )}
              {owner && r.closed && (
                <Link
                  onClick={() =>
                    open({
                      title: "Correct count",
                      op: "shift_correct",
                      initial: { id: r.id, actual: r.actual },
                      fields: [
                        ["actual", "Actual cash", "number"],
                        ["reason", "Reason", "textarea"],
                      ],
                    })
                  }
                >
                  Correct
                </Link>
              )}
            </>
          )}
        />
        {selected && (
          <Modal title="Shift report" wide close={() => show("")}>
            <img src={db.settings.logo} width="150" />
            <h3>
              {who(selected)} · {when(selected.created_at)} –{" "}
              {when(selected.closed)}
            </h3>
            <Totals values={shiftValues(selected)} />
            <p>{selected.remarks}</p>
            <Table
              rows={db.funds.filter((f) => f.shift === focus)}
              cols={{
                Time: (r) => when(r.created_at),
                Type: (r) => r.kind,
                Amount: (r) => money(r.amount),
                Reason: (r) => r.reason,
              }}
            />
            <footer>
              <B onClick={() => window.print()}>Print shift</B>
            </footer>
          </Modal>
        )}
      </>
    );
  } else if (page === "Employees") {
    const edit = (r?: Row) =>
      open({
        title: r ? "Edit employee" : "Invite employee",
        op: "employee",
        initial: r
          ? {
              ...r.data,
              name: r.name,
              email: r.email,
              role: r.role,
              active: r.active,
              id: r.id,
            }
          : { active: true },
        fields: [
          ["name", "Full name"],
          ["email", "Account email", "email"],
          ["role", "Role", roles],
          ["position", "Position", "text", true],
          ["contact", "Phone", "tel", true],
          ["date", "Date hired", "date", true],
          ["rate", "Daily rate (₱)", "number", true],
          ["emergency", "Emergency contact", "text", true],
          ["photo", "Profile photo", "portrait", true],
          ["notes", "Notes", "textarea", true],
          ["active", "Active account", "check"],
        ],
        submit: r ? "Save" : "Create employee",
      });
    const person = db.staff.find((x) => x.id === focus);
    content = (
      <>
        {owner && (
          <div className="actions">
            <Add onClick={() => edit()}>Add employee</Add>
          </div>
        )}
        <Table
          rows={db.staff}
          cols={{
            Employee: (r) => r.name,
            Role: (r) => r.role,
            Status: (r) => <Tag>{r.active ? "Active" : "Inactive"}</Tag>,
            ...(owner
              ? {
                  Email: (r: Row) => r.email,
                  Position: (r: Row) => r.data.position,
                  Phone: (r: Row) => r.data.contact,
                }
              : {}),
            ID: (r) => r.id,
          }}
          actions={(r) => (
            <>
              <Link onClick={() => show(r.id)}>History</Link>
              {owner && (
                <>
                  <Link onClick={() => edit(r)}>Edit</Link>
                  {sb && (
                    <Link
                      onClick={async () => {
                        const { error: e } =
                          await sb!.auth.resetPasswordForEmail(r.email, {
                            redirectTo: location.origin,
                          });
                        if (e) error(e);
                        else toast.success("Reset link requested");
                      }}
                    >
                      Reset password
                    </Link>
                  )}
                </>
              )}
            </>
          )}
        />
        {person && (
          <Modal title={person.name} wide close={() => show("")}>
            <h3>Attendance</h3>
            <Table
              compact
              rows={db.attendance.filter((r) => r.actor === focus)}
              cols={{
                In: (r) => when(r.created_at),
                Out: (r) => when(r.finished),
                Hours: hours,
              }}
            />
            <h3>Cashier shifts</h3>
            <Table
              compact
              rows={db.shifts.filter((r) => r.actor === focus)}
              cols={{
                Start: (r) => when(r.created_at),
                Cash: (r) => money(r.cash),
                Wallets: (r) => money(r.gcash + r.maya),
                Variance: (r) => money(r.variance),
              }}
            />
            <h3>Activity</h3>
            <Table
              rows={db.audit.filter((r) => r.actor === focus)}
              cols={{
                Time: (r) => when(r.created_at),
                Action: (r) => r.action,
                Record: (r) => r.entity,
              }}
            />
          </Modal>
        )}
      </>
    );
  } else if (page === "Attendance") {
    const active = db.attendance.find((x) => x.actor === me && !x.finished);
    content = (
      <>
        <div className="actions">
          {active ? (
            <B
              onClick={() =>
                open({
                  title: "Time out",
                  op: "clock_out",
                  initial: { breaks: 0 },
                  fields: [["breaks", "Total break minutes", "number"]],
                })
              }
            >
              Time out
            </B>
          ) : (
            <B onClick={() => run({ op: "clock_in" }).catch(error)}>Time in</B>
          )}
        </div>
        <Table
          rows={db.attendance}
          cols={{
            Employee: who,
            In: (r) => when(r.created_at),
            Out: (r) => when(r.finished),
            Break: (r) => r.breaks + " min",
            Hours: hours,
            Late: (r) => late(r, db.schedule, +db.settings.late) + " min",
            Overtime: (r) =>
              num(Math.max(0, hours(r) - db.settings.hours || 0)),
          }}
          actions={
            manage
              ? (r) => (
                  <Link
                    onClick={() =>
                      open({
                        title: "Correct attendance",
                        op: "attendance",
                        initial: {
                          id: r.id,
                          start: stamp(r.created_at),
                          end: r.finished ? stamp(r.finished) : "",
                          breaks: r.breaks,
                        },
                        fields: [
                          ["start", "Time in", "datetime-local"],
                          ["end", "Time out", "datetime-local", true],
                          ["breaks", "Break minutes", "number"],
                          ["reason", "Reason", "textarea"],
                        ],
                        prepare: (v) => ({
                          ...v,
                          start: v.start + "+08:00",
                          end: v.end ? v.end + "+08:00" : "",
                        }),
                      })
                    }
                  >
                    Correct
                  </Link>
                )
              : undefined
          }
        />
      </>
    );
  } else {
    const schedule = (r?: Row) =>
      open({
        title: "Schedule shift",
        op: "schedule",
        initial: r
          ? { ...r, starts: stamp(r.starts), ends: stamp(r.ends) }
          : { starts: week + "T08:00", ends: week + "T17:00" },
        fields: [
          ["actor", "Employee", opts(db.staff)],
          ["starts", "From", "datetime-local"],
          ["ends", "To", "datetime-local"],
          ["note", "Notes", "textarea", true],
        ],
        prepare: (v) => ({
          ...v,
          starts: v.starts + "+08:00",
          ends: v.ends + "+08:00",
        }),
      });
    content = (
      <>
        <div className="actions">
          <label>
            Week starting
            <input
              type="date"
              value={week}
              min={offset(lo, -31)}
              max={offset(lo, 55)}
              onChange={(e) => e.target.value && set(e.target.value)}
            />
          </label>
          {manage && <Add onClick={() => schedule()}>Assign shift</Add>}
        </div>
        <section className="panel">
          {Array.from({ length: 7 }, (_, i) => offset(week, i)).map((d) => (
            <div key={d} className="pair">
              <strong>
                {date(d, { weekday: "long", month: "short", day: "numeric" })}
              </strong>
              {db.schedule
                .filter((s) => day(s.starts) === d)
                .map((s) => (
                  <div className="row" key={s.id}>
                    <span>
                      {who(s)} · {time(s.starts)} – {time(s.ends)} {s.note}
                    </span>
                    {manage && <Link onClick={() => schedule(s)}>Edit</Link>}
                  </div>
                ))}
            </div>
          ))}
        </section>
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
