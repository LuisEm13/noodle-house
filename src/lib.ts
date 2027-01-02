import { createClient } from "@supabase/supabase-js";
import { createContext, useContext } from "react";
import { toast } from "sonner";
export type Row = Record<string, any>;
export type Data = {
  me: Row;
  settings: Row;
  summary: Row;
  previous: Row;
  closing: Row;
  pendingChanges?: number;
  pendingLeave?: number;
  demoPeople?: Row[];
} & Record<
  | "daily"
  | "categories"
  | "orders"
  | "customers"
  | "staff"
  | "products"
  | "ingredients"
  | "suppliers"
  | "recipe"
  | "purchases"
  | "funds"
  | "expenses"
  | "waste"
  | "movements"
  | "attendance"
  | "schedule"
  | "rosters"
  | "duties"
  | "training"
  | "unavailable"
  | "rosterHistory"
  | "shiftChanges"
  | "leaveRequests"
  | "shiftNotices"
  | "changeDays"
  | "shifts"
  | "closings"
  | "audit",
  Row[]
>;
export const hostedDemo = import.meta.env.MODE === "hosted-demo";
const url = hostedDemo ? "" : import.meta.env.VITE_SUPABASE_URL;
const key = hostedDemo ? "" : import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const demo = hostedDemo || (import.meta.env.DEV && !url && !key);
export const invited = location.hash.includes("type=invite");
export const sb = url && key ? createClient(url, key) : null;
export const roles = ["Staff", "Trainee", "Manager", "Owner"];
export const paymentMethods = ["Cash", "GCash"];
export const methods = [...paymentMethods, "Bank"];
export const units = ["g", "kg", "ml", "L", "pcs", "packs", "boxes", "bottles"];
export const money = (n = 0) =>
  "₱" +
  Number(n).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
export const num = (n: number) => +Number(n || 0).toFixed(4);
export const stamp = (t: any = new Date()) =>
  new Date(new Date(t).getTime() + 28800000).toISOString().slice(0, 16);
export const day = (t?: any) => stamp(t).slice(0, 10);
export const offset = (d: string, n: number) =>
  day(Date.parse(d) + n * 86400000);
export const date = (
  t: any,
  opts: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
    year: "numeric",
  },
) => new Date(t).toLocaleString("en-US", { timeZone: "Asia/Manila", ...opts });
export const time = (t: any) => date(t, { hour: "numeric", minute: "2-digit" });
export const when = (t: any) =>
  t ? date(t, { day: "numeric", month: "short" }) + ", " + time(t) : "—";
export const sum = (rows: Row[] | null, fn: (r: Row) => number) =>
  (rows || []).reduce((a, r) => a + (Number(fn(r)) || 0), 0);
export const name = (rows: Row[], id: string) =>
  rows?.find((r) => r.id === id)?.name || "—";
export const orderCustomer = (customers: Row[], order: Row) =>
  customers.find((c) => c.id === order.customer)?.name ||
  order.details?.name ||
  "Walk-in";
export const label = (v: string) =>
  v.replaceAll("_", " ").replace(/^./, (x) => x.toUpperCase());
export const range = (preset: string, t = day()) => {
  const week = (new Date(t).getUTCDay() + 6) % 7;
  switch (preset) {
    case "Yesterday":
      return [offset(t, -1), offset(t, -1)];
    case "This week":
      return [offset(t, -week), t];
    case "This month":
      return [t.slice(0, 8) + "01", t];
    case "This year":
      return [t.slice(0, 4) + "-01-01", t];
    default:
      return [t, t];
  }
};
export const valid = (o: Row) =>
  !["Cancelled", "Voided", "Held"].includes(o.status);
export const paymentStatus = (o: Row) =>
  o.refunded
    ? o.refunded === o.paid
      ? "Refunded"
      : "Partially refunded"
    : o.due
      ? o.paid
        ? "Partially paid"
        : "Unpaid"
      : valid(o)
        ? "Paid"
        : o.status;
export const lines = (o: Row) =>
  o.lines.map((l: Row) => l.qty + " × " + l.name).join(", ");
export const groups = (
  rows: Row[],
  by: (r: Row) => string,
  fn: (r: Row) => number,
) => {
  const data = new Map<string, number>();
  for (const r of rows) data.set(by(r), (data.get(by(r)) || 0) + fn(r));
  return Array.from(data, ([name, value]) => ({ name, value })).sort(
    (a, b) => b.value - a.value,
  );
};
export const go = (path: string) => {
  location.hash = path;
};
export type AppState = {
  db: Data;
  lo: string;
  hi: string;
  inRange: (t: string) => boolean;
  manage: boolean;
  owner: boolean;
  busy: boolean;
  run: (command: Row, success?: string) => Promise<string>;
  page: string;
  scheduleDate: string;
  selectDate: (value: string) => void;
  refresh: () => Promise<void>;
  logout: () => void;
};
export const Context = createContext<AppState>(null!);
export const useShop = () => useContext(Context);
export function error(e: any) {
  toast.error(e.message || String(e));
}
async function rpc(role: string, p: Row) {
  // Inline the mode check so Vite skips the worker and test SQL on live builds.
  if (import.meta.env.MODE === "hosted-demo") {
    const { browserRequest } = await import("./browserDemo");
    return browserRequest(role, p);
  }
  if (demo) {
    const response = await fetch("/__example", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role, ...p }),
    });
    const { result, error } = await response.json();
    if (error) throw Error(error);
    return result;
  }
  if (!sb) throw Error("Configure the Supabase URL and publishable key.");
  const { data, error } = await (p.command
    ? sb.rpc("nh_write", { request_id: p.key, p: p.command })
    : sb.rpc("nh_read", p));
  if (error) throw error;
  return data;
}
export async function load(
  role: string,
  lo: string,
  hi: string,
  screen: string,
): Promise<Data> {
  const d = await rpc(role, { lo, hi, screen });
  if (d.settings.methods) {
    const enabled = d.settings.methods.filter((m: string) =>
      paymentMethods.includes(m),
    );
    d.settings.methods = enabled.length ? enabled : ["Cash"];
  }
  if (sb && d.me.data.photo?.startsWith("profiles/")) {
    const { data } = await sb.storage
      .from("nh-documents")
      .createSignedUrl(d.me.data.photo, 3600);
    d.me.data.photo = data?.signedUrl;
  }
  for (const key of [
    "daily",
    "categories",
    "products",
    "customers",
    "ingredients",
    "recipe",
    "suppliers",
    "orders",
    "expenses",
    "movements",
    "staff",
    "shifts",
    "attendance",
    "schedule",
    "rosters",
    "duties",
    "training",
    "unavailable",
    "rosterHistory",
    "shiftChanges",
    "leaveRequests",
    "shiftNotices",
    "changeDays",
    "audit",
    "closings",
    "waste",
    "funds",
    "purchases",
  ])
    d[key] ??= [];
  return d;
}
export async function write(role: string, { selfie, ...command }: Row) {
  const raw = JSON.stringify(command),
    last = sessionStorage.getItem("retry");
  const key =
    last && JSON.parse(last).raw === raw
      ? JSON.parse(last).key
      : crypto.randomUUID();
  sessionStorage.setItem("retry", JSON.stringify({ raw, key }));
  if (command.op === "employee" && !command.id && sb) {
    const { error } = await sb.functions.invoke("employee", {
      body: { email: command.email },
    });
    if (error) throw error;
  }
  const timeInPhoto =
    demo && command.op === "clock_in" && selfie
      ? await encodePhoto(selfie)
      : undefined;
  const result = await rpc(role, { command, key, timeInPhoto });
  sessionStorage.removeItem("retry");
  if (demo) {
    const bus = new BroadcastChannel("nh-local");
    bus.postMessage("refresh");
    bus.close();
  }
  return result;
}
export async function upload(
  file: File,
  privateFile = false,
  portrait = false,
) {
  if (
    ![
      "image/png",
      "image/jpeg",
      "image/webp",
      ...(privateFile ? ["application/pdf"] : []),
    ].includes(file.type) ||
    file.size > 3000000
  )
    throw Error("Use a supported file up to 3 MB");
  if (!sb)
    return new Promise<string>((resolve, reject) => {
      let reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  const bucket = sb.storage.from(
    privateFile || portrait ? "nh-documents" : "nh-images",
  );
  const { data, error } = await bucket.upload(
    (portrait ? "profiles/" : "") +
      crypto.randomUUID() +
      "." +
      file.type.split("/")[1],
    file,
  );
  if (error) throw error;
  return privateFile || portrait
    ? data.path
    : bucket.getPublicUrl(data.path).data.publicUrl;
}
export async function attachment(path: string) {
  if (sb) {
    const { data, error } = await sb.storage
      .from("nh-documents")
      .createSignedUrl(path, 60);
    if (error) throw error;
    path = data.signedUrl;
  }
  const link = document.createElement("a");
  link.href = path;
  link.download = "Document";
  link.target = "_blank";
  link.rel = "noopener";
  link.click();
}
const proofBucket = "nh-gcash-proofs";
function encodePhoto(photo: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(photo);
  });
}
function decodePhoto(encoded: string) {
  return new Blob([Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))], {
    type: "image/jpeg",
  });
}
export async function downloadTimeInPhoto(
  role: string,
  attendancePhotoId: string,
) {
  if (!demo) throw Error("Time-in photo unavailable.");
  return decodePhoto(await rpc(role, { attendancePhotoId }));
}
export async function uploadProof(role: string, photo: Blob): Promise<string> {
  if (demo) return rpc(role, { proof: { photo: await encodePhoto(photo) } });
  if (!sb) throw Error("Storage is unavailable.");
  const { data, error } = await sb.storage
    .from(proofBucket)
    .upload(crypto.randomUUID() + ".jpg", photo, {
      contentType: "image/jpeg",
      upsert: false,
      cacheControl: "0",
    });
  if (error) throw error;
  return data.path;
}
export async function downloadProof(role: string, path: string): Promise<Blob> {
  if (demo) {
    const encoded = await rpc(role, { proof: { path } });
    return decodePhoto(encoded);
  }
  if (!sb) throw Error("Storage is unavailable.");
  const { data, error } = await sb.storage.from(proofBucket).download(path);
  if (error) throw error;
  return data;
}
export function saveFile(
  filename: string,
  content: string,
  type = "text/csv;charset=utf-8",
) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = "Noodle House - " + filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
export function csv(title: string, rows: Row[]) {
  if (!rows.length) return toast.info("No records to export");
  const cols = Object.keys(rows[0]);
  const escape = (x: any) =>
    '"' +
    String(x ?? "")
      .replace(/^(\s*[=+@-])(?=\D)/, "'$1")
      .replaceAll('"', '""') +
    '"';
  saveFile(
    title + ".csv",
    "\ufeff" +
      [cols, ...rows.map((x) => cols.map((c) => x[c]))]
        .map((r) => r.map(escape).join(","))
        .join("\r\n"),
  );
}
