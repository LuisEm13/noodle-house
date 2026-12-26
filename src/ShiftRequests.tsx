import { useState } from "react";
import {
  CalendarClock,
  ArrowRight,
  Plus,
  CalendarDays,
  UserRoundCog,
} from "lucide-react";
import {
  useShop,
  date,
  time,
  name,
  go,
  error,
  type Row,
  type Data,
} from "./lib";
import { B, Link, Modal, Tag, Fields, useForms, type Field } from "./ui";
import "./shiftRequests.css";

const swap = "Shift Swap",
  replacement = "Shift Replacement",
  change = "Schedule Change";
const shiftTime = (s: Row) => time(s.starts) + " – " + time(s.ends);
const title = (d: string) =>
  date(d, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const byDay = (db: Data, d: string) =>
  db.changeDays.find((h) => h.work_day === d);
const names = (db: Data, ids: string[]) =>
  ids.map((id) => [id, name(db.staff, id)]);
const pending = (db: Data, assignment: string) =>
  db.shiftChanges.some(
    (r) => r.status === "Pending" && r.assignment === assignment,
  );
const myShifts = (db: Data) =>
  db.changeDays.filter(
    (h) =>
      h.assignment &&
      h.outgoing.includes(db.me.id) &&
      !pending(db, h.assignment),
  );
const submitted = (t: string) => date(t) + " · " + time(t);

function RequestForm({
  initial,
  close,
}: {
  initial?: string;
  close: () => void;
}) {
  const { db, busy, run } = useShop();
  const [v, set] = useState<Row>({ kind: swap, date: initial || "" });
  const days = myShifts(db);
  const day = days.find((d) => d.work_day === v.date);
  const current = day?.assignment === v.assignment ? day : undefined;
  const replacing = v.kind === replacement;
  const candidates = db.changeDays.filter(
    (d) =>
      d.work_day !== v.date &&
      d.available.includes(db.me.id) &&
      d.outgoing.some(
        (id: string) => v.kind !== swap || current?.available.includes(id),
      ),
  );
  const target = replacing
    ? current
    : candidates.find((d) => d.work_day === v.proposed);
  const partners: string[] = current
    ? replacing
      ? current.available
      : (target?.outgoing ?? []).filter((id: string) =>
          current.available.includes(id),
        )
    : [];
  const valid =
    !!current &&
    !!target &&
    current.available.length > 0 &&
    (v.kind === change || partners.includes(v.cover));
  return (
    <Modal title="Request shift change" close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid) return;
          try {
            await run(
              {
                op: "request_change",
                kind: v.kind,
                date: current.work_day,
                assignment: current.assignment,
                revision: current.revision,
                proposed: target.work_day,
                proposedRevision: target.revision,
                cover: v.kind === change ? undefined : v.cover,
                reason: v.reason,
              },
              "Request submitted for approval",
            );
            close();
          } catch (err) {
            error(err);
          }
        }}
      >
        <p className="shiftHint">
          Your official shift stays the same until a manager or admin approves
          this request.
        </p>
        <div className="requestFields">
          <Fields
            v={v}
            set={(next) => {
              if (next.date !== v.date)
                set({ ...next, assignment: "", proposed: "", cover: "" });
              else if (next.kind !== v.kind || next.assignment !== v.assignment)
                set({ ...next, proposed: "", cover: "" });
              else if (next.proposed !== v.proposed)
                set({ ...next, cover: "" });
              else set(next);
            }}
            fields={[
              ["kind", "Request type", [swap, replacement, change]],
              [
                "date",
                "Affected date",
                days.map((h) => [h.work_day, title(h.work_day)]),
              ],
              [
                "assignment",
                "Current shift",
                day ? [[day.assignment, shiftTime(day)]] : [],
              ],
              ...(replacing
                ? []
                : [
                    [
                      "proposed",
                      "Proposed shift",
                      current
                        ? candidates.map((h) => [
                            h.work_day,
                            title(h.work_day) + " · " + shiftTime(h),
                          ])
                        : [],
                    ] as Field,
                  ]),
              ...(v.kind === change
                ? []
                : [
                    [
                      "cover",
                      replacing ? "Proposed shift · cover" : "Swap partner",
                      names(db, partners).map(([id, n]) => [
                        id,
                        replacing ? n + " · " + shiftTime(current!) : n,
                      ]),
                    ] as Field,
                  ]),
              ["reason", "Reason", "textarea"],
            ]}
          />
        </div>
        {v.kind === change && (
          <p>
            A manager will select cover for your current shift and an employee
            to relieve on the new date.
          </p>
        )}
        {!days.length ? (
          <p className="bad">
            No eligible shifts. Check for an existing request, attendance or an
            open drawer.
          </p>
        ) : current &&
          (!current.available.length || (!replacing && !candidates.length)) ? (
          <p className="bad">
            No eligible coverage for this change. Try another shift or request
            type.
          </p>
        ) : null}
        <footer>
          <B type="button" variant="outline" onClick={close}>
            Cancel
          </B>
          <B disabled={busy || !valid || !v.reason?.trim()}>Submit request</B>
        </footer>
      </form>
    </Modal>
  );
}

export function ScheduleActions({ day }: { day: string }) {
  const { db, manage } = useShop();
  const [show, setShow] = useState(false);
  const { open, form } = useForms();
  const shift = byDay(db, day);
  if (manage) {
    if (!shift?.emergency.length) return null;
    return (
      <>
        <B
          variant="outline"
          onClick={() =>
            open({
              title: "Emergency reassignment",
              op: "emergency_reassign",
              submit: "Reassign now",
              initial: {
                date: day,
                revision: shift.revision,
                proposed: day,
                proposedRevision: shift.revision,
              },
              info: (
                <>
                  <strong>
                    {title(day)} · {shiftTime(shift)}
                  </strong>
                  <p>
                    This updates the roster immediately. Pending requests stay
                    separate. The replacement takes over any training duties.
                  </p>
                  {!shift.available.length && (
                    <p className="bad">No regular cover available.</p>
                  )}
                </>
              ),
              fields: [
                [
                  "assignment",
                  "Replace employee",
                  db.schedule
                    .filter(
                      (s) =>
                        s.work_day === day &&
                        !s.retired &&
                        shift.emergency.includes(s.actor),
                    )
                    .map((s) => [
                      s.id,
                      name(db.staff, s.actor) +
                        (s.absence ? " · " + s.absence : ""),
                    ]),
                ],
                ["cover", "Available cover", names(db, shift.available)],
                ["reason", "Emergency reason", "textarea"],
              ],
            })
          }
        >
          <UserRoundCog />
          Emergency reassignment
        </B>
        {form}
      </>
    );
  }
  if (db.me.role !== "Staff") return null;
  return (
    <div className="flex gap-2 flex-wrap mt-3">
      {myShifts(db).some((h) => h.work_day === day) && (
        <B onClick={() => setShow(true)}>Request shift change</B>
      )}
      <Link onClick={() => go("Shift Requests")}>My requests</Link>
      {show && <RequestForm initial={day} close={() => setShow(false)} />}
    </div>
  );
}

function ChangeDetails({
  item: r,
  cover = r.cover,
  relieved = r.relieved,
}: {
  item: Row;
  cover?: string;
  relieved?: string;
}) {
  const { db } = useShop();
  const different = r.proposed_day !== r.work_day;
  return (
    <div className="shiftDetails">
      <div>
        <small>
          {title(r.work_day)} · {shiftTime(r)}
        </small>
        <strong>
          {name(db.staff, r.employee)} <ArrowRight size={14} />{" "}
          {cover ? name(db.staff, cover) : "Cover needed"}
        </strong>
      </div>
      {different && (
        <div>
          <small>
            {title(r.proposed_day)} · {time(r.proposed_start)} –{" "}
            {time(r.proposed_end)}
          </small>
          <strong>
            {relieved ? name(db.staff, relieved) : "Choose a slot"}{" "}
            <ArrowRight size={14} /> {name(db.staff, r.employee)}
          </strong>
        </div>
      )}
    </div>
  );
}

function Review({ item: r, close }: { item: Row; close: () => void }) {
  const { db, run, busy } = useShop();
  const [v, set] = useState<Row>({});
  const source = byDay(db, r.work_day),
    target = byDay(db, r.proposed_day);
  const partnerless = r.kind === change;
  const canApprove =
    !!source &&
    !!target &&
    source.revision === r.revision &&
    target.revision === r.proposed_revision &&
    source.outgoing.includes(r.employee) &&
    source.available.length > 0 &&
    target.outgoing.length > 0 &&
    (r.kind === replacement || target.available.includes(r.employee)) &&
    (partnerless ||
      (source.available.includes(r.cover) &&
        (r.kind === replacement || target.outgoing.includes(r.relieved))));
  const approve =
    canApprove &&
    (!partnerless ||
      (source.available.includes(v.cover) &&
        target.outgoing.includes(v.relieved)));
  async function decide(status: string) {
    try {
      await run(
        {
          op: "review_change",
          id: r.id,
          status,
          reason: v.note,
          cover: v.cover,
          relieved: v.relieved,
        },
        status === "Approved"
          ? "Request approved and roster updated"
          : "Request rejected. Roster unchanged",
      );
      close();
    } catch (err) {
      error(err);
    }
  }
  return (
    <Modal title="Review shift request" close={close}>
      <strong>
        {r.kind} · {name(db.staff, r.requester)}
      </strong>
      <p className="requestReason">{r.reason}</p>
      <ChangeDetails item={r} cover={v.cover} relieved={v.relieved} />
      <div className="mt-4">
        {partnerless && canApprove && (
          <Fields
            v={v}
            set={set}
            fields={[
              ["cover", "Cover original shift", names(db, source.available)],
              ["relieved", "Relieve on new shift", names(db, target.outgoing)],
            ]}
          />
        )}
        {canApprove ? (
          <p>
            Approval updates the official roster immediately. Each shift will
            have two regular staff. Training duties follow the slot.
          </p>
        ) : (
          <p className="bad">
            The roster or availability has changed, or a shift has ended.
            Approval is blocked. Review the dates or reject this request with an
            explanation.
          </p>
        )}
        <Fields
          v={v}
          set={set}
          fields={[
            [
              "note",
              "Decision note · required for rejection",
              "textarea",
              true,
            ],
          ]}
        />
      </div>
      <footer>
        <B variant="outline" onClick={close}>
          Back
        </B>
        <B
          variant="danger"
          disabled={busy || !v.note?.trim()}
          onClick={() => decide("Rejected")}
        >
          Reject
        </B>
        <B disabled={busy || !approve} onClick={() => decide("Approved")}>
          Approve
        </B>
      </footer>
    </Modal>
  );
}

export function ShiftRequests({ dashboard = false }: { dashboard?: boolean }) {
  const { db, manage } = useShop();
  const [filter, setFilter] = useState("All");
  const [dialog, show] = useState("");
  const { form, confirm } = useForms();
  const list = db.shiftChanges.filter((r) =>
    dashboard
      ? r.status === "Pending"
      : filter === "All" || r.status === filter,
  );
  const review = list.find((r) => r.id === dialog && r.status === "Pending");
  const close = () => show("");
  return (
    <section className={"panel shiftInbox" + (dashboard ? " mb-4" : "")}>
      <div className="row flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <CalendarClock size={19} />
          <h2>
            {dashboard
              ? "Pending shift requests"
              : manage
                ? "Requests & decisions"
                : "My shift requests"}
          </h2>
          {dashboard && <Tag>{list.length}</Tag>}
        </div>
        {dashboard ? (
          <Link onClick={() => go("Shift Requests")}>All requests</Link>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Link onClick={() => go("Work Schedules")}>
              <CalendarDays />
              Work schedules
            </Link>
            {!manage && (
              <B onClick={() => show("new")}>
                <Plus />
                Request shift change
              </B>
            )}
          </div>
        )}
      </div>
      {!dashboard && (
        <>
          <p>
            {manage
              ? "Review pending requests and track previous decisions. Use Work Schedules for emergency reassignment."
              : "You can request a swap, replacement or schedule change. Follow your official roster while a request is pending."}
          </p>
          <div className="chips">
            {["All", "Pending", "Approved", "Rejected", "Cancelled"].map(
              (k) => (
                <button
                  key={k}
                  className={filter === k ? "selected" : ""}
                  aria-pressed={filter === k}
                  onClick={() => setFilter(k)}
                >
                  {k}
                </button>
              ),
            )}
          </div>
        </>
      )}
      {!list.length && (
        <small className="block mt-2">
          {dashboard
            ? "No requests awaiting review."
            : filter === "All"
              ? "No shift requests yet."
              : "No " + filter.toLowerCase() + " requests."}
        </small>
      )}
      {list.map((r) => (
        <article key={r.id} className="shiftRequest">
          <div className="row gap-2 flex-wrap">
            <div className="flex gap-2 items-center flex-wrap">
              <h3>{r.kind}</h3>
              <Tag>{r.status}</Tag>
            </div>
            <small>
              {name(db.staff, r.requester)} · {submitted(r.created_at)}
            </small>
          </div>
          <ChangeDetails item={r} />
          <div className="row gap-2 flex-wrap">
            <div className="flex-1 min-w-0">
              {r.reason && <div className="requestReason">{r.reason}</div>}
              {r.decided_at && (
                <small>
                  {r.status} by {name(db.staff, r.decided_by)} ·{" "}
                  {submitted(r.decided_at)}
                  {r.decision_note ? " · " + r.decision_note : ""}
                </small>
              )}
            </div>
            {r.status === "Pending" &&
              (manage ? (
                <B size="sm" onClick={() => show(r.id)}>
                  Review request
                </B>
              ) : (
                r.requester === db.me.id && (
                  <B
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      confirm(
                        "Cancel this request?",
                        "cancel_change",
                        { id: r.id },
                        false,
                        <p>
                          Your current shift will stay on the official schedule.
                        </p>,
                      )
                    }
                  >
                    Cancel request
                  </B>
                )
              ))}
          </div>
        </article>
      ))}
      {review && manage && <Review item={review} close={close} />}
      {dialog === "new" && !manage && (
        <RequestForm
          close={() => {
            setFilter("All");
            close();
          }}
        />
      )}
      {form}
    </section>
  );
}
