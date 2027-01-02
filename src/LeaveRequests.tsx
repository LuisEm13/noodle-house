import { useState } from "react";
import { CalendarOff, Plus } from "lucide-react";
import { date, day, error, go, name, useShop, when, type Row } from "./lib";
import { B, Fields, Link, Modal, Tag, useForms } from "./ui";
import "./shiftRequests.css";

function period(start: string, end: string) {
  const days = 1 + (Date.parse(end) - Date.parse(start)) / 86400000;
  return start === end
    ? date(start)
    : date(start) + " – " + date(end) + " · " + days + " days";
}

function RequestLeave({ close }: { close: () => void }) {
  const { busy, run } = useShop();
  const [v, set] = useState<Row>({
    start: day(),
    end: day(),
    kind: "Vacation",
  });
  return (
    <Modal title="Request leave" close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await run(
              { ...v, op: "request_leave" },
              "Leave request sent for review",
            );
            close();
          } catch (e) {
            error(e);
          }
        }}
      >
        <Fields
          fields={[
            [
              "kind",
              "Leave type",
              ["Vacation", "Sick", "Emergency", "Personal", "Other"],
            ],
          ]}
          v={v}
          set={set}
        />
        <div className="fields my-3">
          <label>
            Start date
            <input
              type="date"
              required
              value={v.start}
              min={day()}
              onChange={(e) => {
                const start = e.target.value;
                set({
                  ...v,
                  start,
                  end:
                    !v.end || v.end < start || v.start === v.end
                      ? start
                      : v.end,
                });
              }}
            />
          </label>
          <label>
            End date
            <input
              type="date"
              required
              value={v.end}
              min={v.start || day()}
              onChange={(e) => set({ ...v, end: e.target.value })}
            />
          </label>
        </div>
        <Fields fields={[["reason", "Reason", "textarea"]]} v={v} set={set} />
        <p className="shiftHint">
          Your schedule stays the same until a manager approves your request.
        </p>
        <footer>
          <B type="button" variant="outline" onClick={close}>
            Cancel
          </B>
          <B disabled={busy || !v.reason?.trim()}>Submit request</B>
        </footer>
      </form>
    </Modal>
  );
}

function ReviewLeave({
  request: r,
  close,
}: {
  request: Row;
  close: () => void;
}) {
  const { db, run, busy } = useShop();
  const [v, set] = useState<Row>({ status: "Approved" });
  const shifts: Row[] = r.assignments || [];
  const cover = shifts.filter((s) => !s.training);
  const approve = v.status === "Approved";
  const blocked = cover.some((s) => !s.available?.length);
  return (
    <Modal title="Review leave" close={close}>
      <form
        className="requestFields flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await run(
              {
                op: "review_leave",
                id: r.id,
                status: v.status,
                note: v.note,
                covers: approve
                  ? Object.fromEntries(cover.map((s) => [s.id, v[s.id]]))
                  : {},
              },
              approve ? "Leave approved" : "Leave rejected",
            );
            close();
          } catch (e) {
            error(e);
          }
        }}
      >
        <strong>
          {name(db.staff, r.actor)} · {r.kind}
        </strong>
        <div>{period(r.start_day, r.end_day)}</div>
        <p className="requestReason">{r.reason}</p>
        <Fields
          fields={[
            [
              "status",
              "Decision",
              [
                ["Approved", "Approve"],
                ["Rejected", "Reject"],
              ],
            ],
          ]}
          v={v}
          set={set}
        />
        {approve && (
          <>
            <p className="shiftHint">
              {!shifts.length
                ? "No shifts to cover. These dates will be marked unavailable."
                : "Assign cover for each regular shift. Extra training sessions will be excused."}
            </p>
            {shifts.map((s) =>
              s.training ? (
                <p key={s.id}>{date(s.day)} · Training</p>
              ) : s.available?.length ? (
                <Fields
                  key={s.id}
                  fields={[
                    [
                      s.id,
                      "Cover for " + date(s.day),
                      s.available.map((id: string) => [id, name(db.staff, id)]),
                    ],
                  ]}
                  v={v}
                  set={set}
                />
              ) : (
                <p key={s.id} role="alert">
                  No eligible cover for {date(s.day)}. Update Work Schedules
                  first.
                </p>
              ),
            )}
          </>
        )}
        <Fields
          fields={[
            [
              "note",
              approve ? "Decision note (optional)" : "Reason for rejection",
              "textarea",
              approve,
            ],
          ]}
          v={v}
          set={set}
        />
        <footer>
          <B type="button" variant="outline" onClick={close}>
            Cancel
          </B>
          <B
            disabled={
              busy ||
              (approve
                ? blocked || cover.some((s) => !s.available?.includes(v[s.id]))
                : !v.note?.trim())
            }
          >
            {approve ? "Approve leave" : "Reject leave"}
          </B>
        </footer>
      </form>
    </Modal>
  );
}

export function LeaveRequests() {
  const { db, manage } = useShop();
  const [filter, select] = useState("All");
  const [dialog, show] = useState("");
  const { confirm, form } = useForms();
  const list = db.leaveRequests.filter(
    (r) => filter === "All" || r.status === filter,
  );
  const review = db.leaveRequests.find(
    (r) => r.id === dialog && r.status === "Pending",
  );
  const close = () => show("");
  return (
    <section className="panel shiftInbox">
      <div className="row flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <CalendarOff size={19} />
          <h2>{manage ? "Team leave" : "My leave"}</h2>
          {!!db.pendingLeave && <Tag>{db.pendingLeave + " pending"}</Tag>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link onClick={() => go("Work Schedules")}>Work schedules</Link>
          {!manage && (
            <B
              onClick={() => {
                select("All");
                show("new");
              }}
            >
              <Plus />
              Request leave
            </B>
          )}
        </div>
      </div>
      <p>
        {manage
          ? "Review leave dates and arrange coverage before approving."
          : "Request time off and track your manager’s decision here."}
      </p>
      <div className="chips">
        {["All", "Pending", "Approved", "Rejected", "Cancelled"].map(
          (status) => (
            <button
              key={status}
              aria-pressed={filter === status}
              className={filter === status ? "selected" : ""}
              onClick={() => select(status)}
            >
              {status}
            </button>
          ),
        )}
      </div>
      {!list.length && (
        <small className="block mt-3">
          {filter === "All"
            ? "No leave requests yet."
            : "No " + filter.toLowerCase() + " requests."}
        </small>
      )}
      {list.map((r) => (
        <article key={r.id} className="shiftRequest">
          <div className="row flex-wrap gap-2">
            <div className="flex items-center flex-wrap gap-2">
              <strong>
                {manage && name(db.staff, r.actor) + " · "}
                {r.kind} leave
              </strong>
              <Tag>{r.status}</Tag>
            </div>
            {r.status === "Pending" &&
              (manage ? (
                <B size="sm" onClick={() => show(r.id)}>
                  Review leave
                </B>
              ) : (
                <Link
                  onClick={() =>
                    confirm(
                      "Cancel leave request?",
                      "cancel_leave",
                      { id: r.id },
                      false,
                      <p>{period(r.start_day, r.end_day)}</p>,
                    )
                  }
                >
                  Cancel request
                </Link>
              ))}
          </div>
          <div className="shiftDetails">
            <div>
              <small>Leave dates</small>
              <strong>{period(r.start_day, r.end_day)}</strong>
            </div>
            <div>
              <small>Submitted</small>
              <strong>{when(r.created_at)}</strong>
            </div>
            {r.decided_at && (
              <div>
                <small>{r.status} by</small>
                <strong>
                  {name(db.staff, r.decided_by)} · {when(r.decided_at)}
                </strong>
              </div>
            )}
          </div>
          <p className="requestReason">{r.reason}</p>
          {r.decision_note && (
            <p className="requestReason">
              <strong>Decision note</strong> · {r.decision_note}
            </p>
          )}
          {Object.keys(r.covers)
            .sort()
            .map((d) => (
              <div key={d}>
                <small>
                  {date(d)} · Covered by {name(db.staff, r.covers[d])}
                </small>
              </div>
            ))}
        </article>
      ))}
      {dialog === "new" && <RequestLeave close={close} />}
      {review && <ReviewLeave request={review} close={close} />}
      {form}
    </section>
  );
}
