import { useState } from "react";
import { PhotoCapture, Preview } from "./PhotoCapture";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ArrowRightLeft,
  Users,
  Plus,
  X,
} from "lucide-react";
import {
  useShop,
  demo,
  downloadTimeInPhoto,
  day,
  time,
  date,
  name,
  when,
  offset,
  stamp,
  num,
  go,
  error,
  type Data,
  type Row,
} from "./lib";
import {
  B,
  Link,
  Table,
  Tag,
  Modal,
  Fields,
  useForms,
  opts,
  type FormSpec,
} from "./ui";
import "./staffing.css";
import { ScheduleActions } from "./ShiftRequests";

export function hours(r: Row) {
  return r.finished
    ? num(
        (Date.parse(r.finished) - Date.parse(r.created_at)) / 3600000 -
          r.breaks / 60,
      )
    : 0;
}
export function late(r: Row, schedule: Row[], grace: number) {
  const shift = schedule.find((s) => s.id === r.assignment);
  return shift
    ? Math.max(
        0,
        Math.floor(
          (Date.parse(r.created_at) - Date.parse(shift.starts)) / 60000,
        ) - (r.grace ?? grace),
      )
    : 0;
}
const slots = (db: Data, d: string) =>
  db.schedule.filter((s) => s.work_day === d && !s.retired);
const attendance = (db: Data, s: Row) =>
  db.attendance.find((a) => a.assignment === s.id);
const roster = (db: Data, d: string) =>
  db.rosters.find((h) => h.work_day === d);
const present = (s: Row) => !s.absence;
const dateTitle = (d: string) =>
  date(d, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const shiftTime = (s: Row) => time(s.starts) + " – " + time(s.ends);
export function overtime(a: Row, regular: number) {
  return num(Math.max(0, hours(a) - (a.regular_hours ?? regular)));
}
function status(db: Data, s: Row) {
  if (s.absence) return s.absence;
  const a = attendance(db, s);
  if (a)
    return a.finished
      ? "Completed"
      : late(a, db.schedule, db.settings.late)
        ? "Late · on duty"
        : "On duty";
  if (s.actor !== db.me.id && !["Owner", "Manager"].includes(db.me.role))
    return "Assigned";
  return Date.parse(s.ends) < Date.now() ? "Missing punch" : "Scheduled";
}
function pool(db: Data, d: string) {
  const blocked = new Set(
    [
      ...db.unavailable.filter((e) => e.work_day === d),
      ...db.schedule.filter((s) => s.work_day === d && s.absence),
    ].map((e) => e.actor),
  );
  return db.staff.filter(
    (e) =>
      e.active &&
      ["Staff", "Trainee"].includes(e.role) &&
      (!e.data.date || e.data.date <= d) &&
      !blocked.has(e.id),
  );
}
function Person({ s }: { s: Row }) {
  const { db } = useShop();
  const n = name(db.staff, s.actor);
  return (
    <div className="staffPerson">
      <span className="staffInitials">
        {n
          .split(" ")
          .map((x: string) => x[0])
          .slice(0, 2)
          .join("")}
      </span>
      <div>
        <strong>{n}</strong>
        <small>
          {s.training
            ? (s.counted ? "Approved trainee" : "Training") +
              " · " +
              name(db.staff, s.trainer)
            : "All-around staff"}
        </small>
      </div>
      <Tag>{status(db, s)}</Tag>
    </div>
  );
}

export function TodayTeam() {
  const { db, manage, selectDate } = useShop();
  const today = day(),
    all = slots(db, today),
    regular = all.filter((s) => s.counted),
    trainees = all.filter((s) => !s.counted);
  const h = roster(db, today);
  return (
    <section className="panel todayTeam">
      <div className="row flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Users size={19} />
          <h2>Today's team</h2>
          {h?.kind === "Exception" && <Tag>Exception</Tag>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {all.length > 0 && <small>{shiftTime(all[0])}</small>}
          <Link
            onClick={() => {
              selectDate(today);
              go("Work Schedules");
            }}
          >
            <CalendarDays />
            {manage ? "Manage schedule" : "My schedule"}
          </Link>
        </div>
      </div>
      {regular.length ? (
        <div className="staffPair">
          {regular.map((s) => (
            <Person key={s.id} s={s} />
          ))}
        </div>
      ) : (
        <small>
          {h?.kind === "Closed"
            ? "Stall closed today"
            : "No staff assigned yet"}
        </small>
      )}
      {trainees.length > 0 && (
        <small className="block mt-2">
          Training ·{" "}
          {trainees
            .map(
              (s) =>
                name(db.staff, s.actor) + " with " + name(db.staff, s.trainer),
            )
            .join(", ")}
        </small>
      )}
      {regular.some((s) => s.absence) && (
        <small className="bad block mt-2">
          Absence recorded · {regular.filter(present).length} available today
        </small>
      )}
    </section>
  );
}

export function DailyOperations() {
  const { db, run, busy } = useShop();
  const tasks = [
    "Opening",
    "Ingredient prep",
    "Cooking",
    "Packing and serving",
    "Customer service",
    "Cleaning and sanitation",
    "Inventory check",
    "Closing",
  ];
  return (
    <div className="stack">
      <TodayTeam />
      <div className="actions">
        {[
          "Point of Sale",
          "Kitchen Display",
          "Orders",
          "Inventory",
          "Cashier Shifts",
          "Attendance",
        ].map((v, i) => (
          <B key={v} variant={i ? "outline" : "default"} onClick={() => go(v)}>
            {v}
          </B>
        ))}
      </div>
      <section className="panel">
        <div className="row">
          <h2>Shared checklist</h2>
          <small>
            {db.duties.filter((x) => x.done).length} of {tasks.length} done
          </small>
        </div>
        <p>
          Either staff member can complete any task. Open or close your own
          drawer in Cashier Shifts.
        </p>
        <div className="dutyList">
          {tasks.map((task) => {
            const done = db.duties.find((x) => x.task === task && x.done);
            return (
              <label className="check" key={task}>
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={!!done}
                  onChange={(e) =>
                    run({ op: "duty", task, done: e.target.checked }, "").catch(
                      error,
                    )
                  }
                />
                <span>
                  {task}
                  {done && (
                    <small className="block">
                      {name(db.staff, done.actor)} · {time(done.touched)}
                    </small>
                  )}
                </span>
              </label>
            );
          })}
        </div>
      </section>
    </div>
  );
}

export function StockMonitor() {
  const { db } = useShop();
  return (
    <Table
      title="Stock on hand"
      rows={db.ingredients}
      cols={{
        Item: (r) => r.name,
        Category: (r) => r.category,
        Available: (r) => num(r.stock - r.reserved) + " " + r.unit,
        Minimum: (r) => r.minimum + " " + r.unit,
        Expiry: (r) => (r.expiry ? date(r.expiry) : "—"),
        Status: (r) => (
          <Tag>
            {r.stock - r.reserved <= r.minimum ? "Low stock" : "In stock"}
          </Tag>
        ),
      }}
    />
  );
}

function absenceForm(s: Row, db: Data): FormSpec {
  return {
    title: "Record absence",
    op: "absence",
    initial: { id: s.id, status: s.absence || "Excused" },
    info: (
      <p>
        {name(db.staff, s.actor)} · {dateTitle(s.work_day)} · {shiftTime(s)}
      </p>
    ),
    fields: [
      [
        "status",
        "Attendance status",
        [
          ...(s.work_day <= day() ? [["Absent", "Absent"]] : []),
          ["Excused", "Excused · approved leave"],
          ...(s.absence ? [["Clear", "Clear absence"]] : []),
        ],
      ],
      ["reason", "Reason", "textarea"],
    ],
  };
}
function correctionForm(s?: Row, a?: Row): FormSpec {
  return {
    title: a ? "Correct attendance" : "Add missing attendance",
    op: "attendance",
    initial: {
      id: a?.id,
      assignment: s?.id,
      start: stamp(a?.created_at ?? s!.starts),
      end: a?.finished ? stamp(a.finished) : "",
      breaks: a?.breaks ?? 0,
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
  };
}

function VerifyTimeIn({ close }: { close: () => void }) {
  const { db, run, busy } = useShop();
  const [photo, setPhoto] = useState<Blob>();
  const assigned = slots(db, day()).find((s) => s.actor === db.me.id);
  async function confirm() {
    if (!photo || busy) return;
    try {
      await run({ op: "clock_in", selfie: photo }, "Time in recorded");
      close();
    } catch (e) {
      error(e);
    }
  }
  return (
    <Modal
      title="Verify time in"
      close={() => {
        if (!busy) close();
      }}
    >
      <strong>{db.me.name}</strong>
      <div>
        {date(day())}
        {assigned && " · " + shiftTime(assigned)}
      </div>
      <fieldset disabled={busy}>
        <PhotoCapture selfie photo={photo} setPhoto={setPhoto} />
      </fieldset>
      <p className="my-3 text-sm">
        Use a sample photo. Anyone who switches to a manager role in this demo
        can view it.
      </p>
      <div className="row">
        <B variant="ghost" disabled={busy} onClick={close}>
          Cancel
        </B>
        <B disabled={!photo || busy} onClick={confirm}>
          Confirm time in
        </B>
      </div>
    </Modal>
  );
}

export function Attendance() {
  const { db, run, manage, inRange, busy } = useShop(),
    { open, form } = useForms();
  const [verify, setVerify] = useState(false);
  const [saved, setSaved] = useState<{ photo: Blob; punch: Row }>();
  async function viewPhoto(punch: Row) {
    try {
      const photo = await downloadTimeInPhoto(db.me.id, punch.id);
      setSaved({ photo, punch });
    } catch (e) {
      error(e);
    }
  }
  const me = db.me.id,
    active = db.attendance.find((a) => a.actor === me && !a.finished);
  const assigned = slots(db, day()).find((s) => s.actor === me);
  const scheduled = db.schedule.filter(
    (s) =>
      (manage || s.actor === me) &&
      (!s.retired || s.absence) &&
      inRange(s.starts),
  );
  const rows = [
    ...scheduled.map((s) => ({ s, a: attendance(db, s), actor: s.actor })),
    ...db.attendance
      .filter((a) => !scheduled.some((s) => s.id === a.assignment))
      .map((a) => ({ s: undefined, a, actor: a.actor })),
  ];
  const done = !!assigned && !!attendance(db, assigned);
  return (
    <>
      <section className="panel mb-4">
        <div className="row flex-wrap gap-3">
          <div>
            <h2>My attendance</h2>
            <small>
              {active
                ? "In since " + when(active.created_at)
                : assigned
                  ? shiftTime(assigned) + " · " + status(db, assigned)
                  : "No assignment today"}
            </small>
          </div>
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
            <B
              disabled={
                busy || (!manage && (!assigned || !!assigned.absence || done))
              }
              onClick={() =>
                demo ? setVerify(true) : run({ op: "clock_in" }).catch(error)
              }
            >
              Time in
            </B>
          )}
        </div>
      </section>
      <Table
        rows={rows}
        cols={{
          Employee: (r) => name(db.staff, r.actor),
          Shift: (r) =>
            r.s ? date(r.s.work_day) + " · " + shiftTime(r.s) : "Unscheduled",
          Status: (r) => (
            <Tag>
              {r.s ? status(db, r.s) : r.a.finished ? "Completed" : "On duty"}
            </Tag>
          ),
          In: (r) => (r.a ? when(r.a.created_at) : "—"),
          Out: (r) => (r.a?.finished ? when(r.a.finished) : "—"),
          Break: (r) => (r.a ? r.a.breaks + " min" : "—"),
          Hours: (r) => (r.a?.finished ? hours(r.a) : "—"),
          Late: (r) =>
            r.a ? late(r.a, db.schedule, +db.settings.late) + " min" : "—",
          Overtime: (r) =>
            r.a?.finished ? overtime(r.a, db.settings.hours) + " h" : "—",
        }}
        actions={
          manage || rows.some((r) => r.a?.hasPhoto)
            ? (r) => (
                <>
                  {r.a?.hasPhoto && (
                    <Link onClick={() => void viewPhoto(r.a)}>
                      View time-in photo
                    </Link>
                  )}
                  {manage &&
                    !r.s?.retired &&
                    (r.a ? (
                      <Link onClick={() => open(correctionForm(r.s, r.a))}>
                        Correct
                      </Link>
                    ) : (
                      <>
                        {!r.s.absence && r.s.work_day <= day() && (
                          <Link onClick={() => open(correctionForm(r.s))}>
                            Add punch
                          </Link>
                        )}
                        <Link onClick={() => open(absenceForm(r.s, db))}>
                          {r.s.absence ? "Edit absence" : "Absence"}
                        </Link>
                      </>
                    ))}
                </>
              )
            : undefined
        }
      />
      {verify && !active && (
        <VerifyTimeIn key={me} close={() => setVerify(false)} />
      )}
      {saved && (
        <Modal title="Time-in photo" close={() => setSaved(undefined)}>
          <strong>{name(db.staff, saved.punch.actor)}</strong>
          <div>{when(saved.punch.created_at)}</div>
          <Preview photo={saved.photo} alt="Saved time-in photo" />
        </Modal>
      )}
      {form}
    </>
  );
}
function RosterEditor({ d, close }: { d: string; close: () => void }) {
  const { db, busy, run } = useShop();
  const prev = roster(db, d),
    legacy = slots(db, d),
    { plan } = prev || {};
  const initial =
    plan?.staff || legacy.filter((s) => s.counted).map((s) => s.actor);
  const [v, set] = useState<Row>({
    revision: prev?.revision || 0,
    kind: plan?.kind || "Regular",
    start: plan?.start || "09:00",
    end: plan?.end || "21:00",
    staff: initial.length ? initial : ["", ""],
    training: plan?.training || [],
    authorizeTrainee: !!plan?.authorizeTrainee,
    trainer: plan?.trainer || "",
    reason: "",
  });
  const closed = v.kind === "Closed",
    exception = v.kind === "Exception",
    employees = pool(db, d);
  const regular = employees.filter((e) => e.role === "Staff"),
    trainees = employees.filter((e) => e.role === "Trainee");
  const trainers = regular.filter((e) => v.staff.includes(e.id));
  const hasTrainee = v.staff.some((id: string) =>
    trainees.some((t) => t.id === id),
  );
  const used = [...v.staff, ...v.training.map((t: Row) => t.actor)];
  const patch = (changes: Row) => set({ ...v, ...changes });
  function options(people: Row[], current: string) {
    return people
      .filter((e) => !used.includes(e.id) || e.id === current)
      .map((e) => (
        <option key={e.id} value={e.id}>
          {e.name}
          {e.role === "Trainee" ? " · Trainee" : ""}
        </option>
      ));
  }
  const trainerSelect = (value: string, setValue: (s: string) => void) => (
    <label>
      Trainer on duty
      <select value={value} required onChange={(e) => setValue(e.target.value)}>
        <option value="">Choose trainer</option>
        {trainers.map((t) => (
          <option value={t.id} key={t.id}>
            {t.name}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <Modal
      title={prev ? "Change daily team" : "Assign daily team"}
      close={close}
      wide
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await run(
              {
                op: "roster",
                ...v,
                date: d,
                staff: closed ? [] : v.staff,
                training: closed ? [] : v.training,
                trainer: !closed && hasTrainee ? v.trainer : null,
                authorizeTrainee: !closed && hasTrainee && v.authorizeTrainee,
              },
              "Schedule saved",
            );
            close();
          } catch (err) {
            error(err);
          }
        }}
      >
        <h3>{dateTitle(d)}</h3>
        <label>
          Operating arrangement
          <select
            value={v.kind}
            onChange={(e) =>
              patch({
                kind: e.target.value,
                authorizeTrainee: false,
                trainer: "",
                staff:
                  e.target.value === "Regular"
                    ? [0, 1].map((i) =>
                        regular.some((x) => x.id === v.staff[i])
                          ? v.staff[i]
                          : "",
                      )
                    : v.staff.length
                      ? v.staff
                      : ["", ""],
              })
            }
          >
            <option value="Regular">Regular · two all-around staff</option>
            <option value="Exception">Approved exception</option>
            <option value="Closed">Stall closed</option>
          </select>
        </label>
        {!closed && (
          <>
            <Fields
              v={v}
              set={set}
              fields={[
                ["start", "Start time", "time"],
                ["end", "End time", "time"],
              ]}
            />
            {exception && (
              <div className="fields">
                <label>
                  Staff slots
                  <select
                    value={v.staff.length}
                    onChange={(e) =>
                      patch({
                        staff: Array.from(
                          { length: +e.target.value },
                          (_, i) => v.staff[i] || "",
                        ),
                      })
                    }
                  >
                    {[1, 2, 3].map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={v.authorizeTrainee}
                    onChange={(e) =>
                      patch({
                        authorizeTrainee: e.target.checked,
                        staff: v.staff.map((id: string) =>
                          !e.target.checked && trainees.some((t) => t.id === id)
                            ? ""
                            : id,
                        ),
                      })
                    }
                  />
                  Authorize a trainee to count for this day
                </label>
              </div>
            )}
            <div className="fields">
              {v.staff.map((id: string, i: number) => (
                <label key={i}>
                  Staff member {i + 1}
                  <select
                    value={id}
                    required
                    onChange={(e) =>
                      patch({
                        staff: v.staff.map((x: string, j: number) =>
                          i === j ? e.target.value : x,
                        ),
                      })
                    }
                  >
                    <option value="">Choose employee</option>
                    {options(
                      exception && v.authorizeTrainee ? employees : regular,
                      id,
                    )}
                  </select>
                </label>
              ))}
            </div>
            {hasTrainee &&
              trainerSelect(v.trainer, (trainer) => patch({ trainer }))}
            <div className="row flex-wrap gap-2">
              <h3>Additional training</h3>
              <B
                type="button"
                size="sm"
                variant="outline"
                disabled={!trainees.some((t) => !used.includes(t.id))}
                onClick={() =>
                  patch({
                    training: [...v.training, { actor: "", trainer: "" }],
                  })
                }
              >
                <Plus />
                Add trainee
              </B>
            </div>
            <small>
              Additional trainees stay outside the staff count. Training access
              stays restricted.
            </small>
            {v.training.map((line: Row, i: number) => {
              const change = (value: Row) =>
                patch({
                  training: v.training.map((x: Row, j: number) =>
                    i === j ? { ...x, ...value } : x,
                  ),
                });
              return (
                <div key={i} className="flex gap-2 items-end">
                  <div className="fields flex-1 min-w-0">
                    <label>
                      Trainee
                      <select
                        value={line.actor}
                        required
                        onChange={(e) => change({ actor: e.target.value })}
                      >
                        <option value="">Choose trainee</option>
                        {options(trainees, line.actor)}
                      </select>
                    </label>
                    {trainerSelect(line.trainer, (value) =>
                      change({ trainer: value }),
                    )}
                  </div>
                  <B
                    type="button"
                    aria-label="Remove trainee"
                    variant="outline"
                    size="icon"
                    onClick={() =>
                      patch({
                        training: v.training.filter(
                          (_: Row, j: number) => i !== j,
                        ),
                      })
                    }
                  >
                    <X />
                  </B>
                </div>
              );
            })}
          </>
        )}
        <label>
          Reason or notes
          <textarea
            required={!!prev || exception || closed || legacy.length > 0}
            value={v.reason}
            onChange={(e) => patch({ reason: e.target.value })}
            placeholder={
              prev
                ? "Explain the substitution or change"
                : "Required for exceptions and closures"
            }
          />
        </label>
        <footer>
          <B type="button" variant="outline" onClick={close}>
            Cancel
          </B>
          <B disabled={busy}>Save schedule</B>
        </footer>
      </form>
    </Modal>
  );
}

function Swap({ d, close }: { d: string; close: () => void }) {
  const { db, run, busy } = useShop();
  const [v, set] = useState<Row>({});
  const current = db.changeDays.find((h) => h.work_day === d);
  const choices = (date: string): string[][] =>
    (db.changeDays.find((h) => h.work_day === date)?.outgoing || [])
      .filter((id: string) => date === d || current?.available.includes(id))
      .map((id: string) => [id, name(db.staff, id)]);
  const others = db.changeDays.filter(
    (h) =>
      h.work_day !== d &&
      h.available.includes(v.first) &&
      choices(h.work_day).length,
  );
  return (
    <Modal title="Swap shifts" close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await run(
              {
                op: "swap",
                ...v,
                date: d,
                revision: current?.revision,
                otherRevision: others.find((h) => h.work_day === v.other)
                  ?.revision,
              },
              "Both shifts updated",
            );
            close();
          } catch (err) {
            error(err);
          }
        }}
      >
        <p>
          Swap two regular staff assignments across operating days. Both days
          must remain valid.
        </p>
        <Fields
          v={v}
          set={(next) =>
            set(
              next.first !== v.first
                ? { ...next, other: "", second: "" }
                : next.other !== v.other
                  ? { ...next, second: "" }
                  : next,
            )
          }
          fields={[
            ["first", "Employee · " + dateTitle(d), choices(d)],
            [
              "other",
              "Swap with date",
              others.map((h) => [h.work_day, dateTitle(h.work_day)]),
            ],
            [
              "second",
              "Other employee",
              choices(v.other).filter(([id]) => id !== v.first),
            ],
            ["reason", "Reason", "textarea"],
          ]}
        />
        {v.first && !others.length && (
          <small>No compatible shift available.</small>
        )}
        <footer>
          <B type="button" variant="outline" onClick={close}>
            Cancel
          </B>
          <B disabled={busy || !others.length}>Confirm swap</B>
        </footer>
      </form>
    </Modal>
  );
}
export function WorkSchedules() {
  const { db, manage, scheduleDate: d, selectDate } = useShop(),
    { form, open, confirm } = useForms();
  const [dialog, show] = useState(""),
    [tab, setTab] = useState("Upcoming");
  const start = d.slice(0, 7) + "-01";
  const anchor = new Date(start + "T00:00:00Z");
  const changeMonth = (n: number) =>
    new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + n, 1))
      .toISOString()
      .slice(0, 10);
  const end = offset(changeMonth(1), -1),
    days = +end.slice(-2);
  const available = pool(db, d).filter(
    (e) => !slots(db, d).some((s) => s.actor === e.id),
  );
  const h = roster(db, d),
    assigned = slots(db, d),
    today = day(),
    editable = manage && d >= today;
  const inMonth = (s: Row) => s.work_day >= start && s.work_day <= end;
  const upcoming = db.schedule.filter(
    (s) =>
      !s.retired &&
      s.work_day >= today &&
      s.work_day >= start &&
      s.work_day <= end,
  );
  const absent = db.schedule.filter((s) => inMonth(s) && s.absence);
  const unavailable = db.unavailable.filter((x) => x.work_day === d);
  const close = () => show("");
  return (
    <div className="stack rosterPage">
      <div className="rosterLayout">
        <section className="panel monthPanel">
          <div className="row flex-wrap gap-2 mb-4">
            <h2>{date(start, { month: "long", year: "numeric" })}</h2>
            <div className="flex gap-1">
              <B
                variant="outline"
                size="icon"
                aria-label="Previous month"
                onClick={() => selectDate(changeMonth(-1))}
              >
                <ChevronLeft />
              </B>
              <B variant="outline" onClick={() => selectDate(today)}>
                Today
              </B>
              <B
                variant="outline"
                size="icon"
                aria-label="Next month"
                onClick={() => selectDate(changeMonth(1))}
              >
                <ChevronRight />
              </B>
            </div>
          </div>
          <div className="monthGrid">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((x) => (
              <small key={x}>{x}</small>
            ))}
            {Array.from({ length: anchor.getUTCDay() }, (_, i) => (
              <span key={i} />
            ))}
            {Array.from({ length: days }, (_, i) => {
              const dt = offset(start, i),
                team = slots(db, dt).filter((s) => s.counted || !manage),
                kind = roster(db, dt)?.kind;
              const absent = team.some((s) => s.absence);
              const names: string[] = team.map((s) => name(db.staff, s.actor));
              return (
                <button
                  key={dt}
                  aria-label={dt}
                  aria-description={names.join(", ") || kind}
                  title={names.join(", ")}
                  aria-pressed={dt === d}
                  className={dt === today ? "isToday" : ""}
                  onClick={() => selectDate(dt)}
                >
                  <b>{i + 1}</b>
                  {kind === "Closed" ? (
                    <>
                      <span className="longName">Closed</span>
                      <span className="shortName">–</span>
                    </>
                  ) : (
                    team.map((s, j) => (
                      <span className={s.absence ? "bad" : ""} key={s.id}>
                        <span className="longName">
                          {names[j].split(" ")[0]}
                        </span>
                        <span className="shortName">
                          {names[j]
                            .split(/\s+/)
                            .slice(0, 2)
                            .map((n) => n[0])
                            .join("")}
                        </span>
                      </span>
                    ))
                  )}
                  {team.length > 0 && (
                    <i
                      className={
                        absent
                          ? "missing"
                          : kind === "Exception"
                            ? "special"
                            : ""
                      }
                    />
                  )}
                </button>
              );
            })}
          </div>
          <div className="legend">
            <small>
              <i />
              Scheduled
            </small>
            <small>
              <i className="special" />
              Exception
            </small>
            <small>
              <i className="missing" />
              Absence
            </small>
          </div>
        </section>
        <section className="panel dayPlan">
          <div className="row flex-wrap gap-1">
            <h2>{dateTitle(d)}</h2>
            <Tag>
              {h?.kind || (assigned.length ? "Scheduled" : "Unscheduled")}
            </Tag>
          </div>
          {assigned.length > 0 && (
            <small>
              {shiftTime(assigned[0])} ·{" "}
              {assigned.filter((s) => s.counted && present(s)).length}{" "}
              {manage ? "staff available" : "assigned"}
            </small>
          )}
          {h?.reason && <p>{h.reason}</p>}
          {assigned.map((s) => (
            <div className="teamSlot" key={s.id}>
              <Person s={s} />
              {manage && !attendance(db, s) && (
                <Link onClick={() => open(absenceForm(s, db))}>
                  {s.absence ? "Edit absence" : "Record absence"}
                </Link>
              )}
            </div>
          ))}
          {!assigned.length && (
            <p>
              {h?.kind === "Closed"
                ? "Stall closed"
                : manage
                  ? "No team assigned. Choose two regular staff for an operating day."
                  : "No shift assigned to you."}
            </p>
          )}
          {editable && (
            <div className="flex gap-2 flex-wrap my-3">
              <B onClick={() => show("team")}>
                {h || assigned.length ? "Edit team" : "Assign team"}
              </B>
              {db.changeDays.some(
                (x) => x.work_day === d && x.outgoing.length,
              ) && (
                <B variant="outline" onClick={() => show("swap")}>
                  <ArrowRightLeft />
                  Swap shifts
                </B>
              )}
              <ScheduleActions day={d} />
            </div>
          )}
          {!manage && <ScheduleActions day={d} />}
          {manage && (
            <div className="mt-4">
              <h3>Available employees</h3>
              <div className="flex flex-wrap gap-2 my-2">
                {available.map((e) => (
                  <Tag key={e.id}>
                    {e.name + (e.role === "Trainee" ? " · Trainee" : "")}
                  </Tag>
                ))}
                {!available.length && (
                  <small>No other employees available</small>
                )}
              </div>
              {unavailable.map((e) => (
                <div key={e.id} className="row">
                  <small>
                    {name(db.staff, e.actor)} · {e.reason}
                  </small>
                  {editable && !e.leave_id && (
                    <Link
                      onClick={() =>
                        confirm("Make available?", "availability", {
                          actor: e.actor,
                          date: d,
                          available: true,
                        })
                      }
                    >
                      Restore
                    </Link>
                  )}
                </div>
              ))}
              {editable && available.length > 0 && (
                <Link
                  onClick={() =>
                    open({
                      title: "Mark unavailable",
                      op: "availability",
                      initial: { date: d },
                      info: <p>{dateTitle(d)}</p>,
                      fields: [
                        ["actor", "Employee", opts(available)],
                        ["reason", "Reason", "textarea"],
                      ],
                    })
                  }
                >
                  Mark unavailable
                </Link>
              )}
            </div>
          )}
        </section>
      </div>
      <div className="chips">
        {[
          "Upcoming",
          "All shifts",
          "Absences",
          ...(manage ? ["History"] : []),
        ].map((k) => (
          <button
            key={k}
            className={k === tab ? "selected" : ""}
            onClick={() => setTab(k)}
          >
            {k}
          </button>
        ))}
      </div>
      {tab === "History" ? (
        <Table
          title="Schedule history"
          rows={db.rosterHistory.filter((r) => r.day >= start && r.day <= end)}
          cols={{
            Day: (r) => date(r.day),
            Version: (r) => r.revision,
            Team: (r) => r.plan.names.join(", ") || "Closed",
            Training: (r) =>
              r.plan.training
                .map(
                  (l: Row) =>
                    name(db.staff, l.actor) + " / " + name(db.staff, l.trainer),
                )
                .join(", ") || "—",
            Shift: (r) =>
              r.plan.kind === "Closed"
                ? "—"
                : r.plan.start + " – " + r.plan.end,
            Arrangement: (r) => r.plan.kind,
            Reason: (r) => r.reason || "Initial schedule",
            "Changed by": (r) => r.by,
            Updated: (r) => when(r.at),
          }}
        />
      ) : (
        <Table
          key={tab}
          title={date(start, { month: "long", year: "numeric" })}
          rows={
            tab === "Upcoming"
              ? upcoming
              : tab === "Absences"
                ? absent
                : db.schedule.filter((s) => inMonth(s) && !s.retired)
          }
          cols={{
            Date: (s) => date(s.work_day),
            Employee: (s) => name(db.staff, s.actor),
            Shift: shiftTime,
            Assignment: (s) =>
              s.training
                ? "Training with " + name(db.staff, s.trainer)
                : "All-around staff",
            Attendance: (s) => <Tag>{status(db, s)}</Tag>,
            ...(manage ? { Reason: (s: Row) => s.absence_reason || "—" } : {}),
          }}
          actions={(s) => (
            <Link
              onClick={() => {
                selectDate(s.work_day);
                window.scrollTo(0, 0);
              }}
            >
              View day
            </Link>
          )}
        />
      )}
      {dialog === "team" && <RosterEditor d={d} close={close} />}
      {dialog === "swap" && <Swap d={d} close={close} />}
      {form}
    </div>
  );
}
