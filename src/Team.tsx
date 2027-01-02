import { useState } from "react";
import { toast } from "sonner";
import { ShiftRequests } from "./ShiftRequests";
import { LeaveRequests } from "./LeaveRequests";
import {
  day,
  when,
  date,
  name,
  money,
  paymentMethods,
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
    ...(r.maya ? { Maya: r.maya } : {}),
    cash_in: r.cash_in,
    cash_out: r.cash_out,
    cash_refunds: r.refunds,
    transactions: String(r.transactions),
    expected: r.expected,
    actual: r.actual,
    variance: r.variance,
  };
}
import {
  hours,
  Attendance,
  DailyOperations,
  WorkSchedules,
  StockMonitor,
} from "./Staffing";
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
          {paymentMethods.map((m) => (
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
        ["hours", "Hours before overtime", "number"],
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
  const { db, owner, manage, page } = useShop(),
    { open, form } = useForms();
  const [focus, show] = useState("");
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
        title: r ? "Edit employee" : "Add employee",
        op: "employee",
        initial: r
          ? {
              ...r.data,
              name: r.name,
              email: r.email,
              role: r.role,
              employment: r.employment,
              id: r.id,
            }
          : { employment: "Active", role: "Staff", date: day() },
        fields: [
          ["name", "Full name"],
          ["email", "Account email", "email"],
          [
            "role",
            "Access",
            (r?.role === "Trainee" ? ["Trainee"] : roles).map((role) => [
              role,
              role === "Staff" ? "All-around staff" : role,
            ]),
          ],
          [
            "employment",
            "Employment status",
            ["Active", "Inactive", "Resigned"],
          ],
          ["position", "Position", "text", true],
          ["contact", "Phone", "tel", true],
          ["date", "Date hired", "date"],
          ["rate", "Daily rate (₱)", "number", true],
          ["emergency", "Emergency contact", "text", true],
          ["photo", "Profile photo", "portrait", true],
          ["notes", "Notes", "textarea", true],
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
            Access: (r) => (r.role === "Staff" ? "All-around staff" : r.role),
            Status: (r) => <Tag>{r.employment}</Tag>,
            Hired: (r) => (r.data.date ? date(r.data.date) : "—"),
            Phone: (r) => r.data.contact,
            Training: (r) => {
              const last = db.training.find((t) => t.actor === r.id);
              return last
                ? last.progress + "% · " + name(db.staff, last.trainer)
                : "—";
            },
            ...(owner
              ? {
                  Email: (r: Row) => r.email,
                  Position: (r: Row) => r.data.position,
                }
              : {}),
            ID: (r) => r.id,
          }}
          actions={(r) => (
            <>
              <Link onClick={() => show(r.id)}>History</Link>
              {r.active && r.role === "Trainee" && (
                <Link
                  onClick={() =>
                    open({
                      title: "Training review · " + r.name,
                      op: "training",
                      initial: {
                        actor: r.id,
                        trainer:
                          db.training.find((t) => t.actor === r.id)?.trainer ||
                          db.schedule.find(
                            (s) => s.actor === r.id && !s.retired,
                          )?.trainer,
                        progress:
                          db.training.find((t) => t.actor === r.id)?.progress ??
                          0,
                      },
                      fields: [
                        [
                          "trainer",
                          "Trainer",
                          opts(db.staff.filter((e) => e.role === "Staff")),
                        ],
                        ["progress", "Progress (%)", "number"],
                        ["evaluation", "Evaluation", "textarea"],
                      ],
                    })
                  }
                >
                  Review training
                </Link>
              )}
              {owner && r.active && r.role === "Trainee" && (
                <Link
                  onClick={() =>
                    open({
                      title: "Promote " + r.name,
                      op: "employee",
                      initial: {
                        ...r.data,
                        id: r.id,
                        name: r.name,
                        email: r.email,
                        role: "Staff",
                        position: "All-around staff",
                        employment: "Active",
                        promote: true,
                      },
                      info: (
                        <p>
                          Complete or reassign training shifts before promotion.
                          Access to stall operations starts on a regular
                          scheduled day.
                        </p>
                      ),
                      fields: [["reason", "Promotion reason", "textarea"]],
                      submit: "Promote to staff",
                    })
                  }
                >
                  Promote
                </Link>
              )}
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
            <p>
              {person.role === "Staff" ? "All-around staff" : person.role} ·{" "}
              {person.employment} · {person.data.contact || "No phone recorded"}
            </p>
            <h3>Schedule history</h3>
            <Table
              compact
              rows={db.schedule.filter((s) => s.actor === focus)}
              cols={{
                Shift: (s) => when(s.starts),
                Trainer: (s) => (s.trainer ? name(db.staff, s.trainer) : "—"),
                Status: (s) =>
                  s.absence || (s.retired ? "Replaced" : "Scheduled"),
              }}
            />
            {(person.role === "Trainee" ||
              db.training.some((x) => x.actor === focus)) && (
              <>
                <h3>Training history</h3>
                <Table
                  compact
                  rows={db.training.filter((x) => x.actor === focus)}
                  cols={{
                    Date: (t) => date(t.created_at),
                    Trainer: (t) => name(db.staff, t.trainer),
                    Progress: (t) => t.progress + "%",
                    Evaluation: (t) => t.evaluation,
                  }}
                />
              </>
            )}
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
  } else if (page === "Attendance") return <Attendance />;
  else if (page === "Work Schedules") return <WorkSchedules />;
  else if (page === "Shift Requests") return <ShiftRequests />;
  else if (page === "Leave Requests") return <LeaveRequests />;
  else if (page === "Daily Operations") return <DailyOperations />;
  else if (page === "Inventory") return <StockMonitor />;
  return (
    <>
      {content}
      {form}
    </>
  );
}
