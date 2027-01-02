import { useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  X,
  Search,
  Printer,
  Download,
  Plus,
  Camera,
  ChevronRight,
  ChevronLeft,
} from "lucide-react";
import { Button as B } from "./components/ui/button";
import {
  useShop,
  error,
  money,
  num,
  label,
  csv,
  upload,
  type Row,
} from "./lib";
export { B };
export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  return (
    <Dialog.Root open onOpenChange={(o) => !o && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content
          aria-describedby={undefined}
          className={"modal " + (wide ? "wide" : "")}
        >
          <header className="row noPrint">
            <Dialog.Title>{title}</Dialog.Title>
            <B variant="ghost" size="icon" onClick={close} aria-label="Close">
              <X />
            </B>
          </header>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function SearchBox({
  value,
  set,
  placeholder = "Search…",
}: {
  value: string;
  set: (s: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="search">
      <Search size={17} />
      <input
        type="search"
        placeholder={placeholder}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </div>
  );
}
export function Tag({ children }: { children: ReactNode }) {
  const s = String(children);
  return (
    <span
      className={
        "tag " +
        (/^(Paid|Completed|Received|Ready|Active|Approved|Sufficient|Closed|In stock|Reconciled|Open|On duty|Regular)/.test(
          s,
        )
          ? "green"
          : /^(Rejected|Cancelled|Voided|Inactive|Out |Unpaid|Archived|Refunded|Late|Shortage|Absent|Resigned|Missing|Low stock)/.test(
                s,
              )
            ? "red"
            : /^(Confirmed|Takeout|Scheduled)/.test(s)
              ? "blue"
              : "orange")
      }
    >
      {children}
    </span>
  );
}
export function Totals({ values, raw = [] }: { values: Row; raw?: string[] }) {
  return (
    <div className="totals">
      {Object.entries(values).map(([k, v]) => (
        <div key={k}>
          <small>{label(k)}</small>
          <strong>
            {typeof v === "number" && !raw.includes(k) ? money(v) : (v ?? "—")}
          </strong>
        </div>
      ))}
    </div>
  );
}
export function Empty({ text = "No records found" }: { text?: string }) {
  return <div className="empty">{text}</div>;
}
export type Columns = Record<string, (row: Row) => any>;
export function Table({
  rows,
  cols,
  actions,
  title,
  children,
  compact = false,
  select,
}: {
  rows: Row[];
  cols: Columns;
  actions?: (r: Row) => ReactNode;
  title?: string;
  children?: ReactNode;
  compact?: boolean;
  select?: (r: Row) => void;
}) {
  const { page } = useShop(),
    [q, set] = useState(""),
    [pos, setPos] = useState(0);
  const format = (r: Row) =>
    Object.fromEntries(
      Object.entries(cols).map(([k, fn]) => {
        const v = fn(r);
        return [k, typeof v === "object" ? (v?.props?.children ?? "") : v];
      }),
    );
  const filtered = q
    ? rows.filter((r) =>
        Object.values(format(r))
          .join(" ")
          .toLowerCase()
          .includes(q.toLowerCase()),
      )
    : rows;
  const start = Math.min(
    pos,
    Math.max(0, Math.floor((filtered.length - 1) / 25) * 25),
  );
  return (
    <section className={"panel tablePanel " + (compact ? "compact" : "")}>
      {!compact && (
        <div className="toolbar noPrint">
          {title && <h2>{title}</h2>}
          <SearchBox
            value={q}
            set={(v) => {
              set(v);
              setPos(0);
            }}
          />
          {children}
          <div className="flex gap-1 ml-auto">
            <B
              variant="ghost"
              size="icon"
              aria-label="Export CSV"
              title="Export CSV"
              onClick={() => csv(title || page, filtered.map(format))}
            >
              <Download />
            </B>
            <B
              variant="ghost"
              size="icon"
              aria-label="Print"
              onClick={() => window.print()}
            >
              <Printer />
            </B>
          </div>
        </div>
      )}
      <div
        className="scroller"
        tabIndex={0}
        role="region"
        aria-label={(title || page) + " table"}
      >
        <table>
          <thead>
            <tr>
              {Object.keys(cols).map((k) => (
                <th key={k}>{k}</th>
              ))}
              {actions && <th className="noPrint">Actions</th>}
            </tr>
          </thead>
          <tbody>
            {filtered.map((r, i) =>
              i < start - 1 || i > start + 25 ? (
                <tr key={i} className="printOnly">
                  {Object.values(format(r)).map((s, j) => (
                    <td key={j}>{String(s ?? "")}</td>
                  ))}
                </tr>
              ) : (
                <tr
                  key={i}
                  className={
                    (select ? "clickable " : "") +
                    (i < start || i >= start + 25 ? "printOnly" : "")
                  }
                  onClick={() => select?.(r)}
                  tabIndex={select ? 0 : undefined}
                  onKeyDown={(e) => {
                    if (
                      select &&
                      e.currentTarget === e.target &&
                      (e.key === "Enter" || e.key === " ")
                    ) {
                      e.preventDefault();
                      select(r);
                    }
                  }}
                >
                  {Object.values(cols).map((fn, j) => (
                    <td key={j}>{fn(r) ?? "—"}</td>
                  ))}
                  {actions && (
                    <td className="noPrint">
                      <div className="flex gap-1 justify-end">{actions(r)}</div>
                    </td>
                  )}
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      {!filtered.length && <Empty />}
      {filtered.length > 25 && (
        <div className="row pager noPrint">
          <small>
            {start + 1}–{Math.min(filtered.length, start + 25)} of{" "}
            {filtered.length}
          </small>
          <div>
            <B
              variant="ghost"
              size="icon"
              disabled={!start}
              aria-label="Previous page"
              onClick={() => setPos(start - 25)}
            >
              <ChevronLeft />
            </B>
            <B
              variant="ghost"
              size="icon"
              disabled={start + 25 >= filtered.length}
              aria-label="Next page"
              onClick={() => setPos(start + 25)}
            >
              <ChevronRight />
            </B>
          </div>
        </div>
      )}
    </section>
  );
}
export type Field = [string, string, (string | any[])?, boolean?, number?];
export const opts = (rows: Row[]) =>
  rows.filter((x) => x.active !== false).map((x) => [x.id, x.name]);
export function Fields({
  fields,
  v,
  set,
}: {
  fields: Field[];
  v: Row;
  set: (x: Row) => void;
}) {
  const [loading, setLoading] = useState(false);
  return (
    <div className="fields">
      {fields.map(([key, title, type = "text", optional, min]) => {
        const value = v[key] ?? "",
          change = (x: any) => set({ ...v, [key]: x }),
          props = {
            "aria-label": title,
            value,
            required: !optional,
            onChange: (e: any) => change(e.target.value),
          };
        if (type === "check")
          return (
            <label key={key} className="check">
              <input
                type="checkbox"
                checked={!!value}
                onChange={(e) => change(e.target.checked)}
              />
              {title}
            </label>
          );
        if (type === "image" || type === "portrait" || type === "file")
          return (
            <label className="span upload" key={key}>
              {(type === "image" ||
                (type === "portrait" && value?.startsWith("data:"))) &&
              value ? (
                <img className="thumb" src={value} />
              ) : (
                <Camera size={18} />
              )}{" "}
              {loading ? "Uploading…" : title}
              <input
                type="file"
                accept={
                  "image/jpeg,image/png,image/webp" +
                  (type === "file" ? ",application/pdf" : "")
                }
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    setLoading(true);
                    try {
                      change(
                        await upload(f, type === "file", type === "portrait"),
                      );
                    } catch (e) {
                      error(e);
                    } finally {
                      setLoading(false);
                    }
                  }
                }}
              />
              {loading && (
                <input
                  required
                  value=""
                  aria-label="Wait for upload"
                  onChange={() => {}}
                />
              )}
            </label>
          );
        return (
          <label key={key} className={type === "textarea" ? "span" : ""}>
            {title}
            {Array.isArray(type) ? (
              <select {...props}>
                <option value="">{optional ? "None" : "Select…"}</option>
                {type.map((a) => {
                  const [id, n] = Array.isArray(a) ? a : [a, a];
                  return (
                    <option key={id} value={id}>
                      {n}
                    </option>
                  );
                })}
              </select>
            ) : type === "textarea" ? (
              <textarea {...props} />
            ) : (
              <input
                type={type}
                min={min ?? (type === "number" ? 0 : undefined)}
                step={type === "number" ? "any" : undefined}
                {...props}
              />
            )}
          </label>
        );
      })}
    </div>
  );
}
export type FormSpec = {
  title: string;
  fields: Field[];
  initial?: Row;
  op: string;
  info?: ReactNode;
  submit?: string;
  extra?: (v: Row, set: (x: Row) => void) => ReactNode;
  prepare?: (v: Row) => Row;
  after?: (id: string, data: Row) => void;
};
export function FormModal({
  spec,
  close,
}: {
  spec: FormSpec;
  close: () => void;
}) {
  const { run, busy } = useShop(),
    [v, set] = useState<Row>(spec.initial || {});
  return (
    <Modal wide={!!spec.extra} title={spec.title} close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const id = await run({ ...(spec.prepare?.(v) ?? v), op: spec.op });
            close();
            spec.after?.(id, v);
          } catch (e) {
            error(e);
          }
        }}
      >
        {spec.info}
        <Fields fields={spec.fields} v={v} set={set} />
        {spec.extra?.(v, set)}
        <footer>
          <B type="button" variant="outline" onClick={close}>
            Cancel
          </B>
          <B disabled={busy}>{spec.submit || "Save"}</B>
        </footer>
      </form>
    </Modal>
  );
}
export function useForms() {
  const [spec, open] = useState<FormSpec | null>(null);
  const confirm = (
    title: string,
    op: string,
    initial: Row,
    reason = false,
    info?: ReactNode,
  ) =>
    open({
      title,
      op,
      initial,
      fields: reason ? [["reason", "Reason", "textarea"]] : [],
      submit: "Confirm",
      info: info || <p>This action will be recorded in business history.</p>,
    });
  return {
    open,
    confirm,
    form: spec && <FormModal spec={spec} close={() => open(null)} />,
  };
}
export function Add({
  onClick,
  children,
}: {
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <B onClick={onClick}>
      <Plus />
      {children}
    </B>
  );
}
export function Link({
  onClick,
  children,
}: {
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <B type="button" variant="ghost" size="sm" onClick={onClick}>
      {children}
    </B>
  );
}
export function pairs(r: Row) {
  return Object.entries(r).map(([k, v]) => (
    <div className="row pair" key={k}>
      <span>{label(k)}</span>
      <strong>{typeof v === "number" ? num(v) : String(v ?? "—")}</strong>
    </div>
  ));
}
