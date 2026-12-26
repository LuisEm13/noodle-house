# Deployment and recovery

The live target is a new dedicated Supabase project plus a Vercel project with permission to host commercial workloads. The existing food bazaar database must remain separate. Check costs before provisioning. [Supabase's project limits](https://supabase.com/docs/guides/platform/billing-on-supabase) apply across organizations. [Vercel's Hobby terms](https://vercel.com/legal/terms) limit usage to personal or non-commercial work.

## Personal demo on Vercel

The personal demo runs entirely in the browser. It uses a [PGlite worker](https://pglite.dev/docs/multi-tab-worker) and IndexedDB, with the example menu and transactions bundled at build time. It does not require a Supabase account or a running development server.

The GitHub project uses the root `vercel.json` to build the no-login demo. Vercel serves only `dist-demo/noodle-house-demo/dist`. Keep the SQL migrations, sample menu and local seed script available during the build. To verify locally, run both commands from the workspace root.

```powershell
npm.cmd run build:demo
npm.cmd run test:demo
```

Pushing to `main` triggers deployment to [the public demo](https://noodle-house-one.vercel.app). Keep real customer data and payment images out of the demo. Live setup starts below.

## 1. Prepare the database

Use a supported Supabase CLI or the Supabase dashboard. Confirm the project reference and absence of existing Noodle House migrations. An existing shared project can have unrelated tables, grants, users or policies.

```powershell
supabase login
supabase link --project-ref YOUR_NOODLE_HOUSE_REF
supabase db push --dry-run
supabase db push
supabase functions deploy employee --project-ref YOUR_NOODLE_HOUSE_REF
```

If CLI installation fails on Windows, apply each migration in order in the dedicated project's SQL editor and deploy the function from the dashboard. Keep a record of applied files and reconcile migration history before later using the CLI. Follow the official [migration workflow](https://supabase.com/docs/guides/deployment/database-migrations) and [function deployment instructions](https://supabase.com/docs/guides/functions/deploy).

| Migration suffix | Creates |
| --- | --- |
| 0100 foundation | Private shop schema, staff, catalog, ledgers, indexes, audit triggers, RLS and a public refresh signal |
| 0200 orders | Recipe costing, availability, order lifecycle, reservations, consumption, collections and reversals |
| 0300 reporting | Shift reconciliation, balances, earnings, summaries and role-filtered reads |
| 0400 commands | Authorized transactional write RPC, replay handling and daily closing |
| 0500 storage | Image and document buckets, Storage policies and the owner check for invitations |
| 0600 gcash_proof | Private GCash photos, access policies and validation for new payments |
| 0700 staffing | All-around staff access, two-person schedules, availability, training, duties and linked punches |
| 0800 shift_changes | Staff requests, manager decisions, in-app notices, conflict checks and emergency coverage |

Back up an existing dedicated database and apply only the missing migrations in order. For a database through 0700, apply `20261226000800_shift_changes.sql` once before updating the app. For one through 0600, apply 0700 first. It converts the former Cashier and Kitchen accounts to Staff, preserves historical shifts and links existing punches by Manila date. Review active accounts and their existing assignments before opening. Make future rosters in Work Schedules. Only the local and browser demos load `local/roster.sql`.

Keep schema `nh` outside the Data API exposed schemas. Private tables have RLS and no direct client grants. The app uses only public RPC entry points. The public Realtime signal exposes a version counter. Confirm `public.nh_updates` appears in the Supabase Realtime publication. It contains no ticket data. A change triggers a fresh role-filtered read. The app also refreshes periodically.

Optional sample setup runs `supabase/sample-menu.sql` once on a new database. It creates example products, costs and recipes, all editable. Opening stock is zero. Never import `local/example.sql` into the live database. Verify pricing, recipes, counts, business hours and local tax treatment with the owner before opening.

## 2. Bootstrap the owner

In Supabase Auth, disable public registration, set the correct Site URL, allow the exact application redirect URL and configure transactional mail. Create one confirmed Auth user for the owner. Replace both example values below in the dedicated project's SQL editor. Check that exactly one row is returned.

```sql
insert into nh.staff(id,name,email,role)
select id,'Owner name',lower(email),'Owner'
from auth.users where lower(email)='owner@example.com'
returning id,name,role;
```

No default live administrator or password is shipped. Use Employees while signed in as owner to invite other employees. Never share an account. Deactivate staff before revoking old sessions in Supabase Auth. Close the employee's drawer before deactivation. The database checks active status on every RPC.

The invite function uses Supabase's runtime environment for `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`. The function validates the caller's bearer token via the database owner RPC before calling the privileged Auth API. The gateway JWT flag in `supabase/config.toml` leaves token validation to that function. Verify unauthenticated and non-owner requests fail before use. Invitations and profile assignment are separate operations. If assignment fails, verify the account email and retry. A user without a staff row has no shop access.

## 3. Configure the frontend

Copy `.env.example` to `.env.local` and set the project URL and publishable key from the dedicated Supabase project. Use the HTTPS origin only, removing any path such as `/auth/v1/.well-known/jwks.json`. Keep `.env.example` empty of project values.

```dotenv
VITE_SUPABASE_URL=https://YOUR_NOODLE_HOUSE_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLIC_CLIENT_KEY
```

Never put service-role credentials, database passwords, personal access tokens or secret keys into Vite environment variables. Use `npm.cmd run dev:supabase` to test the configured project locally on port 5175. The default `npm.cmd run dev` starts the isolated demo. Restart the Supabase dev server after changing the file. Run a local production build with `npm.cmd run build` and serve it with `npm.cmd run preview`. Check that the landing page requires an individual sign-in.

The logo and product photos are public assets. Employee portraits, invoices and expense documents use private storage and signed links. Owners and managers can read private documents. Staff can read their own assigned portrait. Restrict access to report downloads and the JSON workspace export. They contain business and employee data.

Keep `nh-gcash-proofs` private. The POS saves each proof as a JPEG up to 3 MB. The cashier who uploaded it, managers and the owner can retrieve it. Include this bucket in your Storage backups and recovery tests. An interrupted checkout may leave an unlinked upload. Check the payment records and pending retries before applying any retention policy.

## 4. Host on Vercel

Select a commercial-use eligible team. Set up a separate authenticated deployment. Replace the demo configuration in that deployment with `npm run build` and output directory `dist`. Update its Content Security Policy to allow the project’s Supabase HTTPS and WebSocket endpoints and signed images. Set both public Vite variables in the target environment before building. Use the dedicated project for production and keep test transactions in a separate test database. Confirm the domain in Supabase Auth redirects. Never expose Vite's development server.

## 5. Live acceptance checks before opening

- Test invite acceptance, password reset and deactivation with individual Owner, Manager, Staff and Trainee accounts. Verify restricted RPCs fail even when called directly.
- Upload a menu photo and a private invoice. Verify that a cashier cannot access the invoice. Confirm the employee invitation endpoint rejects requests without owner credentials.
- Use two terminals for the final portion of a recipe. Confirm only one order succeeds and the other reports insufficient stock. Check the movement history.
- Test real Realtime delivery between separate POS and kitchen devices. Verify the kitchen display omits payment information, pricing and delivery contacts. Confirm off-duty employees and trainees cannot operate the POS or change orders.
- Verify manual wallet references against the merchant account. Repeat a reference and confirm rejection. Check both 58 mm and 80 mm paper on the physical printers.
- On the actual cashier device over HTTPS, use a test confirmation to check camera access, retake and the fallback when permission is denied. Check that GCash requires a photo even on a split payment. Reopen it under Transactions and verify that another staff member and trainees cannot retrieve it.
- Reconcile the drawer with cash, non-cash, discount, unpaid order, refund, purchase and waste examples. Confirm the snapshot and exports remain correct after reloading.
- Load test with representative transaction and audit volumes. Test a recovery drill before relying on this system for live business.

## 6. Back up and restore

Keep encrypted, access-restricted backups off the application host. Choose a retention schedule appropriate to the business. Capture a database backup before schema changes and regularly after closing. Use the project's database backups or a secure PostgreSQL environment with the direct connection in `PGHOST`, `PGDATABASE`, `PGUSER` and a protected password file. A supplemental application-schema backup can be created with the following commands.

```powershell
pg_dump --format=custom --schema=nh --no-owner --file=noodle-house.dump
pg_restore --list noodle-house.dump
```

The schema-only selection above includes the schema's rows, definitions and sequences. It omits Auth identities, public RPC definitions, Storage objects and platform configuration. Keep the migration sources and function deployment alongside recovery records. Protect the full project backup and back up buckets separately, since [database backups exclude uploaded Storage objects](https://supabase.com/docs/guides/platform/backups). The Settings export is a period-limited report, unsuitable as a database backup.

For recovery, stop writes. Restore the full project into a separate isolated environment, preserve employee Auth UUIDs, restore bucket contents and policies, then redeploy the function and check migration history. When using only the supplemental dump, restore the original Auth identities first, restore into an empty application schema and recreate public entry points and policies from the corresponding migrations. Do not replay all DDL over restored tables. Verify sequence positions, RLS, active accounts, inventory, ledger totals, latest closing snapshots and sample receipts. Switch traffic only after verification. Keep the original system intact until reconciliation succeeds.
