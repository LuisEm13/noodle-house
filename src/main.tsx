import {
  useEffect,
  useState,
  useRef,
  useCallback,
  lazy,
  Suspense,
} from "react";
import { createRoot } from "react-dom/client";
import { Toaster, toast } from "sonner";
import {
  PanelLeft,
  CalendarDays,
  ChevronDown,
  Plus,
  Sun,
  Moon,
  Bell,
  LayoutDashboard,
  Monitor,
  ClipboardList,
  ChefHat,
  ReceiptText,
  Wallet,
  Utensils,
  Tags,
  Package,
  BookOpen,
  ArrowLeftRight,
  CalendarClock,
  CalendarOff,
  Truck,
  ShoppingCart,
  Trash2,
  Users,
  ChartNoAxesCombined,
  Coins,
  FileText,
  Landmark,
  CalendarCheck,
  Contact,
  Clock,
  CalendarRange,
  Activity,
  FileChartColumn,
  History,
  Settings,
  LogOut,
  CircleUser,
  Store,
  KeyRound,
  Menu as MenuIcon,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  Context,
  load,
  write,
  go,
  day,
  date,
  range,
  offset,
  demo,
  hostedDemo,
  sb,
  invited,
  error,
  type Data,
  type Row,
} from "./lib";
import { B, Modal, Empty } from "./ui";
import "@fontsource-variable/inter";
import "./style.css";
const Dashboard = lazy(() => import("./Dashboard"));
const Operations = lazy(() => import("./Operations"));
const Manage = lazy(() => import("./Manage"));
const Reports = lazy(() => import("./Reports"));
const Team = lazy(() => import("./Team"));
const groups: [string, [string, LucideIcon, string?][]][] = [
  ["Overview", [["Dashboard", LayoutDashboard]]],
  [
    "Restaurant operations",
    [
      ["Daily Operations", ClipboardList, "S"],
      ["Point of Sale", Monitor, "S"],
      ["Orders", ClipboardList, "S"],
      ["Kitchen Display", ChefHat, "S"],
      ["Transactions", ReceiptText, "S"],
      ["Cashier Shifts", Wallet, "S"],
    ],
  ],
  [
    "Menu & inventory",
    [
      ["Products", Utensils],
      ["Categories", Tags],
      ["Inventory", Package, "S"],
      ["Recipes & Costing", BookOpen],
      ["Stock Movements", ArrowLeftRight],
      ["Suppliers", Truck],
      ["Purchases", ShoppingCart],
      ["Waste & Spoilage", Trash2],
    ],
  ],
  ["Customers", [["Customers", Users, "S"]]],
  [
    "Finance",
    [
      ["Sales Monitoring", ChartNoAxesCombined],
      ["Expenses", Coins],
      ["Capital Management", Landmark, "O"],
      ["Profit & Loss", FileText],
      ["Daily Sales Closing", CalendarCheck],
    ],
  ],
  [
    "Employee management",
    [
      ["Employees", Contact],
      ["Attendance", Clock, "All"],
      ["Work Schedules", CalendarRange, "All"],
      ["Shift Requests", CalendarClock, "Staff"],
      ["Leave Requests", CalendarOff, "All"],
      ["Employee Activity", Activity],
    ],
  ],
  [
    "Reports",
    [
      ["Sales Reports", FileChartColumn],
      ["Inventory Reports", Package],
      ["Financial Reports", Coins],
      ["Employee Reports", Users],
    ],
  ],
  [
    "System",
    [
      ["Business History", History],
      ["Settings", Settings, "O"],
    ],
  ],
];
const screen = () => {
  try {
    return location.hash.includes("=")
      ? ""
      : decodeURIComponent(location.hash.slice(1));
  } catch {
    return "";
  }
};
function Login({
  enter,
  reset,
}: {
  enter: (s: string) => void;
  reset: boolean;
}) {
  const [mode, set] = useState(reset ? "Reset password" : "Sign in"),
    [busy, wait] = useState(false);
  return (
    <main className="login">
      <section className="panel">
        <img src="/logo.webp" alt="Noodle House" />
        <h1>{mode}</h1>
        <p>Employee access • Noodle House</p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            wait(true);
            const f = new FormData(e.currentTarget),
              email = String(f.get("email")),
              password = String(f.get("password"));
            try {
              if (!sb)
                throw Error("Supabase environment variables are missing.");
              const { error: err } =
                mode === "Reset password"
                  ? await sb.auth.updateUser({ password })
                  : mode === "Forgot password"
                    ? await sb.auth.resetPasswordForEmail(email, {
                        redirectTo: location.origin,
                      })
                    : await sb.auth.signInWithPassword({ email, password });
              if (err) throw err;
              if (mode === "Reset password") {
                toast.success("Password saved");
                enter("session");
              }
              if (mode === "Forgot password")
                toast.success("Check your inbox for a reset link.");
            } catch (e) {
              error(e);
            } finally {
              wait(false);
            }
          }}
        >
          {mode !== "Reset password" && (
            <label>
              Email
              <input type="email" name="email" required />
            </label>
          )}
          {mode !== "Forgot password" && (
            <label>
              {reset ? "New password" : "Password"}
              <input
                type="password"
                required
                name="password"
                minLength={reset ? 10 : 1}
              />
            </label>
          )}
          <B disabled={busy} className="w-full">
            {mode === "Forgot password" ? "Send reset link" : mode}
          </B>
          {mode !== "Reset password" && (
            <B
              type="button"
              variant="ghost"
              onClick={() =>
                set(mode === "Sign in" ? "Forgot password" : "Sign in")
              }
            >
              {mode === "Sign in" ? "Forgot password?" : "Back to sign in"}
            </B>
          )}
        </form>
      </section>
    </main>
  );
}
function App() {
  const [role, session] = useState(() => {
      if (!demo) return "";
      const saved = sessionStorage.getItem("nh-demo-role");
      return saved && /^[0-9a-f-]{36}$/.test(saved) ? saved : "Owner";
    }),
    [route, routeTo] = useState(screen),
    [db, data] = useState<Data | null>(null),
    [msg, fail] = useState(""),
    [busy, wait] = useState(false),
    lock = useRef(false),
    demoRead = useRef<Promise<Data> | null>(null),
    seq = useRef(0);
  const [today, tick] = useState(day()),
    [scheduleDate, selectDate] = useState(day()),
    [preset, choose] = useState("Today"),
    [custom, change] = useState([today, today]),
    [fly, show] = useState(""),
    [dark, theme] = useState(localStorage.theme === "dark"),
    [small, collapse] = useState(false),
    [mobile, menu] = useState(false),
    [drawer, setDrawer] = useState(
      () => matchMedia("(width < 1024px)").matches,
    ),
    [tip, setTip] = useState<{ label: string; top: number }>();
  const toggle = useRef<HTMLButtonElement>(null);
  const closeDrawer = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const query = matchMedia("(width < 1024px)");
    const resize = () => {
      setDrawer(query.matches);
      menu(false);
      setTip(undefined);
    };
    query.addEventListener("change", resize);
    return () => query.removeEventListener("change", resize);
  }, []);
  useEffect(() => {
    if (!mobile) return;
    closeDrawer.current?.focus();
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") menu(false);
    };
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("keydown", escape);
      toggle.current?.focus({ preventScroll: true });
    };
  }, [mobile]);
  function navTip(el: HTMLElement, label: string) {
    if (!small || drawer) return;
    const box = el.getBoundingClientRect();
    setTip({
      label,
      top: Math.max(22, Math.min(innerHeight - 22, box.top + box.height / 2)),
    });
  }
  const [lo, hi] =
    route === "Work Schedules"
      ? [scheduleDate, scheduleDate]
      : route === "Daily Operations"
        ? [today, today]
        : preset === "Custom"
          ? custom
          : range(preset, today);
  const refresh = useCallback(async () => {
    if (!role || role === "reset") return;
    const id = ++seq.current;
    try {
      // The browser demo has a single database worker. During rapid navigation
      // skip superseded reads before they can queue up ahead of a write.
      if (hostedDemo && demoRead.current) {
        await demoRead.current.catch(() => undefined);
        if (id !== seq.current) return;
      }
      const result = load(role, lo, hi, route);
      if (hostedDemo) demoRead.current = result;
      const d = await result;
      if (id === seq.current) {
        data(d);
        fail("");
      }
    } catch (e: any) {
      if (id === seq.current) {
        fail(e.message);
        data(null);
      }
    } finally {
      if (hostedDemo && id === seq.current) demoRead.current = null;
    }
  }, [role, lo, hi, route]);
  useEffect(() => {
    const nav = () => {
      routeTo(screen());
      show("");
      menu(false);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", nav);
    const auth = sb?.auth.onAuthStateChange((event, s) =>
      session((prev) =>
        event === "PASSWORD_RECOVERY" || (s && invited && event === "SIGNED_IN")
          ? "reset"
          : s
            ? prev === "reset"
              ? "reset"
              : "session"
            : "",
      ),
    );
    const timer = setInterval(() => tick(day()), 30000);
    return () => {
      window.removeEventListener("hashchange", nav);
      clearInterval(timer);
      auth?.data.subscription.unsubscribe();
    };
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.theme = dark ? "dark" : "light";
  }, [dark]);
  useEffect(() => {
    if (!role || role === "reset") return;
    void refresh();
    const local = demo ? new BroadcastChannel("nh-local") : null;
    // run() already awaits a fresh read after each successful write. A
    // concurrent background refresh must not supersede that read.
    const syncIfIdle = () => {
      if (!lock.current) void refresh();
    };
    if (local) local.onmessage = syncIfIdle;
    const chan = sb
      ?.channel("nh")
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "nh_updates" },
        syncIfIdle,
      )
      .subscribe();
    const timer = setInterval(
      () => {
        if (!document.hidden) syncIfIdle();
      },
      demo ? 15000 : 60000,
    );
    return () => {
      seq.current++;
      clearInterval(timer);
      local?.close();
      if (chan) void sb?.removeChannel(chan);
    };
  }, [refresh, role]);
  function changeRole(next: string) {
    if (demo) sessionStorage.setItem("nh-demo-role", next);
    session(next);
    data(null);
    fail("");
    show("");
    menu(false);
    sessionStorage.removeItem("retry");
    go("");
  }
  async function logout() {
    if (demo) return show("account");
    await sb?.auth.signOut();
    changeRole("");
  }
  if (!demo && (!role || role === "reset"))
    return <Login enter={session} reset={role === "reset"} />;
  if (!db)
    return (
      <div className="login">
        <div className="text-center">
          <img width="215" src="/logo.webp" alt="Noodle House" />
          {msg ? (
            <>
              <p>{msg}</p>
              <B onClick={refresh}>Retry</B>{" "}
              {demo ? (
                role !== "Owner" && (
                  <B variant="outline" onClick={() => changeRole("Owner")}>
                    Return to Owner
                  </B>
                )
              ) : (
                <B variant="outline" onClick={logout}>
                  Sign out
                </B>
              )}
            </>
          ) : (
            <p>
              {hostedDemo
                ? "Preparing your demo in this browser…"
                : "Loading workspace…"}
            </p>
          )}
        </div>
      </div>
    );
  const { me, settings } = db,
    owner = me.role === "Owner",
    manage = owner || me.role === "Manager";
  const visible = groups
    .map(([g, items]) => ({
      g,
      items: items.filter(
        ([title, , permission]) =>
          owner ||
          (me.role === "Staff" && permission === "Staff") ||
          (me.role === "Staff" &&
            title === "Cashier Shifts" &&
            me.drawerOpen) ||
          (manage
            ? permission !== "O"
            : permission === "All" || (me.onDuty && permission === "S")),
      ),
    }))
    .filter((g) => g.items.length);
  const allowed = visible.flatMap((g) => g.items.map((i) => i[0]));
  const page = allowed.includes(route) ? route : allowed[0];
  const inRange = (t: string) => !!t && day(t) >= lo && day(t) <= hi;
  const run = async (command: Row, success = "Saved") => {
    if (lock.current) throw Error("Saving previous action");
    wait(true);
    lock.current = true;
    try {
      const id = await write(role, command);
      await refresh();
      if (success) toast.success(success);
      return id;
    } finally {
      wait(false);
      lock.current = false;
    }
  };
  const low = db.ingredients.filter((i) => i.active && i.stock <= i.minimum),
    expiry = db.ingredients.filter(
      (i) =>
        i.active && i.expiry && i.expiry <= offset(today, +settings.expiry),
    ),
    pending = db.orders.filter((o) =>
      ["Confirmed", "Preparing", "Ready"].includes(o.status),
    );
  const alerts = [
    ...(manage && db.pendingLeave
      ? [["Leave requests", db.pendingLeave + " pending", "Leave Requests"]]
      : []),
    ...(manage && db.pendingChanges
      ? [["Shift requests", db.pendingChanges + " pending", "Shift Requests"]]
      : []),
    ...db.shiftNotices.map((n) => [
      n.kind + " · " + n.status,
      date(n.day) + (n.proposed !== n.day ? " ↔ " + date(n.proposed) : ""),
      "Shift Requests",
      n.id,
    ]),
    ...low.map((i) => [i.name, i.stock + " " + i.unit + " left", "Inventory"]),
    ...expiry.map((i) => [i.name, "Expires " + date(i.expiry), "Inventory"]),
    ...pending.map((o) => [
      o.number,
      o.status,
      allowed.includes("Kitchen Display") ? "Kitchen Display" : "Orders",
    ]),
  ];
  const POS = page === "Point of Sale",
    dashboard = page === "Dashboard",
    showDate =
      !POS &&
      ![
        "Products",
        "Recipes & Costing",
        "Categories",
        "Inventory",
        "Suppliers",
        "Settings",
        "Employees",
        "Daily Operations",
        "Work Schedules",
        "Shift Requests",
        "Leave Requests",
      ].includes(page);
  const Page = dashboard
    ? Dashboard
    : ["Point of Sale", "Orders", "Kitchen Display", "Transactions"].includes(
          page,
        )
      ? Operations
      : [
            "Sales Monitoring",
            "Profit & Loss",
            "Daily Sales Closing",
            "Business History",
            "Employee Activity",
          ].includes(page) || page.endsWith("Reports")
        ? Reports
        : [
              "Settings",
              "Cashier Shifts",
              "Attendance",
              "Work Schedules",
              "Shift Requests",
              "Leave Requests",
              "Employees",
              "Daily Operations",
            ].includes(page) ||
            (page === "Inventory" && !manage)
          ? Team
          : Manage;
  return (
    <Context.Provider
      value={{
        db,
        lo,
        hi,
        inRange,
        manage,
        owner,
        busy,
        run,
        page,
        scheduleDate,
        selectDate,
        refresh,
        logout,
      }}
    >
      <div
        className={"app " + (small ? "narrow " : "") + (mobile ? "mobile" : "")}
        onKeyDown={(e) => {
          if (e.key === "Escape") setTip(undefined);
        }}
      >
        {mobile && (
          <button
            className="scrim"
            tabIndex={-1}
            aria-label="Close menu"
            onClick={() => menu(false)}
          />
        )}
        <aside
          id="navigation"
          aria-label="Main navigation"
          inert={drawer && !mobile}
        >
          <div className="brand">
            <img src={settings.logo} alt="Noodle House" />
            <button
              ref={closeDrawer}
              aria-label="Close navigation"
              onClick={() => menu(false)}
            >
              <X />
            </button>
          </div>
          <nav onScroll={() => setTip(undefined)}>
            {visible.map(({ g, items }) => (
              <div key={g}>
                <h4>{g}</h4>
                {items.map(([n, Icon]) => (
                  <a
                    key={n}
                    className={page === n ? "active" : ""}
                    href={"#" + n}
                    aria-label={n}
                    aria-current={page === n ? "page" : undefined}
                    onMouseEnter={(e) => navTip(e.currentTarget, n)}
                    onMouseLeave={() => setTip(undefined)}
                    onFocus={(e) => navTip(e.currentTarget, n)}
                    onBlur={() => setTip(undefined)}
                    onClick={() => {
                      menu(false);
                      setTip(undefined);
                    }}
                  >
                    <Icon />
                    <span>{n}</span>
                    {n === "Orders" && pending.length > 0 && (
                      <b>{pending.length}</b>
                    )}
                    {n === "Inventory" && low.length > 0 && (
                      <b className="amber">{low.length}</b>
                    )}
                  </a>
                ))}
              </div>
            ))}
          </nav>
          <div className="sidebarFoot" onClick={() => menu(false)}>
            <button onClick={() => show("account")} title="Account">
              <Store />
              <span>
                {hostedDemo
                  ? "Browser demo"
                  : demo
                    ? "Local demo"
                    : "Noodle House"}
              </span>
            </button>
            {demo ? (
              <button
                title="Switch demo role"
                aria-label="Switch demo role"
                onClick={() => show("account")}
              >
                <Users />
              </button>
            ) : (
              <button title="Sign out" aria-label="Sign out" onClick={logout}>
                <LogOut />
              </button>
            )}
          </div>
        </aside>
        {small && !drawer && tip && (
          <div
            className="navTip noPrint"
            role="tooltip"
            style={{ top: tip.top }}
          >
            {tip.label}
          </div>
        )}
        <main inert={mobile}>
          <header className="top noPrint">
            <button
              aria-label="Toggle sidebar"
              ref={toggle}
              aria-expanded={drawer ? mobile : !small}
              aria-controls="navigation"
              className="toggle"
              onClick={() => {
                setTip(undefined);
                if (drawer) menu(!mobile);
                else collapse(!small);
              }}
            >
              <PanelLeft className="desktopIcon" />
              <MenuIcon className="mobileIcon" />
            </button>
            <div className="topDate">
              {date(today, {
                weekday: "long",
                month: "long",
                day: "numeric",
                year: "numeric",
              })}
            </div>
            <img
              className="mobileLogo"
              src={settings.logo}
              alt="Noodle House"
            />
            <div className="flex-1" />
            <B
              size="icon"
              variant="ghost"
              aria-label="Toggle theme"
              onClick={() => theme(!dark)}
            >
              {dark ? <Sun /> : <Moon />}
            </B>
            <B
              variant="ghost"
              size="icon"
              className="relative"
              aria-label="Notifications"
              onClick={() => show("Notifications")}
            >
              <Bell />
              {alerts.length > 0 && <i />}
            </B>
            <button
              className="profile"
              aria-label="Account"
              onClick={() => show("account")}
            >
              <span className="avatar">
                {me.data.photo ? (
                  <img src={me.data.photo} />
                ) : (
                  me.name
                    .split(" ")
                    .map((n: string) => n[0])
                    .slice(0, 2)
                    .join("")
                )}
              </span>
              <span>
                {me.name}
                <small>{me.role === "Owner" ? "Owner / Admin" : me.role}</small>
              </span>
              <ChevronDown size={16} />
            </button>
          </header>
          <div className="content">
            {hostedDemo && (
              <div className="demoNotice noPrint rounded-lg bg-amber-50 border border-amber-200 text-amber-950">
                <strong>Demo only.</strong> Use sample details and photos.
                Changes stay in this browser.
              </div>
            )}
            <div className="printOnly">
              <img width="165" src={settings.logo} />
              {settings.name} · {lo} – {hi}
            </div>
            <div className="row heading">
              <h1>{page}</h1>
              <div className="flex gap-3 items-center flex-wrap noPrint">
                {showDate && (
                  <button
                    className="dateBtn"
                    onClick={() => {
                      change([lo, hi]);
                      show("Date range");
                    }}
                  >
                    <CalendarDays size={17} />
                    {preset === "Custom" ? lo + " – " + hi : preset}
                    <ChevronDown size={15} />
                  </button>
                )}
                {(dashboard || page === "Orders") && (
                  <B onClick={() => go("Point of Sale")}>
                    <Plus />
                    New order
                  </B>
                )}
              </div>
            </div>
            <Suspense fallback={<Empty text="Loading…" />}>
              <Page key={dashboard ? page + lo + hi : page} />
            </Suspense>
          </div>
        </main>
      </div>
      {fly === "Date range" && (
        <Modal title="Date range" close={() => show("")}>
          <div className="chips">
            {["Today", "Yesterday", "This week", "This month", "This year"].map(
              (s) => (
                <button
                  key={s}
                  onClick={() => {
                    choose(s);
                    show("");
                  }}
                  className={s === preset ? "selected" : ""}
                >
                  {s}
                </button>
              ),
            )}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              if (String(f.get("start")) > String(f.get("end")))
                return void toast.error("Choose a valid range");
              change([String(f.get("start")), String(f.get("end"))]);
              choose("Custom");
              show("");
            }}
          >
            <div className="fields">
              <label>
                From
                <input
                  type="date"
                  required
                  name="start"
                  defaultValue={custom[0]}
                />
              </label>
              <label>
                Through
                <input
                  type="date"
                  required
                  name="end"
                  defaultValue={custom[1]}
                />
              </label>
            </div>
            <footer>
              <B>Apply range</B>
            </footer>
          </form>
        </Modal>
      )}
      {fly === "Notifications" && (
        <Modal title={fly} close={() => show("")}>
          {alerts.map(([n, s, l, notice], i) => (
            <button
              key={i}
              className="row pair w-full"
              onClick={async () => {
                if (notice) {
                  try {
                    await run({ op: "read_shift_notice", id: notice }, "");
                  } catch (e) {
                    error(e);
                    return;
                  }
                }
                go(l);
                show("");
              }}
            >
              <strong>{n}</strong>
              <span>{s}</span>
            </button>
          ))}
          {!alerts.length && <Empty text="You’re up to date" />}
        </Modal>
      )}
      {fly === "account" && (
        <Modal title={me.name} close={() => show("")}>
          <p>
            {me.email} · {me.role}
          </p>
          {demo ? (
            <fieldset disabled={busy} className="min-w-0">
              <legend className="mb-2 font-semibold">Switch demo role</legend>
              <div className="grid grid-cols-1 min-[375px]:grid-cols-2 gap-2">
                {db.demoPeople?.map((r) => (
                  <B
                    key={r.id}
                    variant={me.id === r.id ? "default" : "outline"}
                    aria-pressed={me.id === r.id}
                    onClick={() =>
                      me.id !== r.id ? changeRole(r.id) : show("")
                    }
                    className="h-auto py-2 flex-col min-w-0"
                  >
                    <span className="max-w-full">{r.name}</span>
                    <span className="text-xs font-normal">{r.role}</span>
                  </B>
                ))}
              </div>
            </fieldset>
          ) : (
            <B
              variant="outline"
              onClick={() => {
                show("");
                session("reset");
              }}
            >
              <KeyRound />
              Change password
            </B>
          )}
          <footer>
            <B
              variant="outline"
              onClick={() => {
                show("");
                go("Attendance");
              }}
            >
              <CircleUser />
              Attendance
            </B>
            {!demo && <B onClick={logout}>Sign out</B>}
          </footer>
        </Modal>
      )}
    </Context.Provider>
  );
}
createRoot(document.getElementById("root")!).render(
  <>
    <App />
    <Toaster richColors position="bottom-right" />
  </>,
);
