# Noodle House

Single food cart management for Hong Kong fried noodles and siomai. The UI uses React, Vite, TypeScript, Tailwind CSS, a shadcn-style Button, Radix Dialog, Inter, Lucide and Recharts. The live backend targets Supabase Auth, PostgreSQL, Realtime, Storage and an employee invitation Edge Function.

## Run the local example

Use Node.js 22.12+ or Node.js 24. Run the following from this folder in PowerShell.

```powershell
npm.cmd ci
npm.cmd run dev
```

Open [Noodle House](http://127.0.0.1:5173). The default dev server opens the local dashboard directly as the example owner. Select the profile in the top right to choose an example employee. The tab remembers your choice. Ana Cruz has a sample drawer with a ₱300 float. Open your own shift in **Cashier Shifts** to test cash as owner.

The first launch creates a week of example sales with 5–10 orders per day, based on the Manila date. The demo stores your changes in `.local/cart-demo-5173.tar.gz`. Tabs at the same address share data. An optional second demo (`npm.cmd run dev:demo`) uses its own database at port 5174. Earlier snapshots in `.local/demo.tar.gz` remain untouched.

Both demos ignore Supabase environment files. When the live project is ready, use `npm.cmd run dev:supabase` on port 5175 to load `.env.local` and test employee sign-in. Production builds use the configured Supabase project.

**Use example data only in local mode.** Anyone using the loopback demo can switch roles. Do not serve the development process to the internet or enter personal data. Vite builds exclude the demo backend. A production build without Supabase variables will show a configuration error on sign-in.

## Public browser demo

Run `npm.cmd run build:demo` and then `npm.cmd run test:demo` to build and test the standalone demo. It opens without sign-in and creates a sample database in the browser. Changes persist across reloads in the same browser profile at the same address. Other devices and separate browser profiles have their own data. Clear site data for the demo address to start again.

Use sample names and photos only. Anyone sharing the browser profile can switch roles and view its demo records. The public demo cannot process payments or access the Supabase project. For hosting instructions see [Deployment and recovery](DEPLOYMENT.md).

## Verification

```powershell
npm.cmd test
npm.cmd run test:ui
npm.cmd run build
```

The database tests create disposable PostgreSQL databases and exercise the SQL as the authenticated role. The Storage policy test uses a local stand-in for the managed tables. The browser suite starts an isolated Vite server on port 5407 and uses headless Microsoft Edge. The example database and live Supabase project are separate from this test. UI evidence goes into `test-results`. Vite writes the build into `dist`.

See [Deployment and recovery](DEPLOYMENT.md) for the dedicated Supabase configuration, owner bootstrap, rollout checks and Vercel settings. See [Artwork](assets/README.md) for the banner reconstruction, illustrative photography and exact prompts.

## Two-person staffing

1. In **Employees**, the owner maintains profiles, contact details, hire dates and employment status. Inactive and resigned employees stay in history and cannot work shifts. Staff and Trainee are separate access levels. The owner can promote a trainee after finishing or reassigning their training shifts.
2. In **Work Schedules**, choose a Manila calendar date. **Assign team** saves both regular staff together for one same-day shift. Unsaved dates have no assignments. Mark unavailable employees before scheduling. **Edit team** supports substitutions. **Swap shifts** exchanges two regular employees across dates in one transaction. The History tab lists prior plans, authors and reasons. Attendance already linked to a shift stays attached.
3. For training, add a trainee and choose an assigned trainer. **Review training** records the trainer, progress and evaluation. In an approved exception a trainee can fill a counted slot with explicit approval, a regular trainer and a reason. Trainees retain access only to schedules and attendance until promotion. Exceptions allow one to three counted slots. A closed day has none.
4. Both regular staff assigned today can take orders, collect payments, prepare food, serve customers and monitor inventory. **Daily Operations** includes their shared checklist, including opening, hygiene and closing. Each uses a separate drawer. Final financial reconciliation is reserved for management. Off-duty staff see schedules, shift requests and their attendance.
5. Use **Attendance** to record time in and out. Managers and owners can add missed punches, correct a punch with a reason, or mark an absence as absent or excused. A missing punch is flagged for review. Late minutes use the shift start and configured grace period. Overtime uses hours worked after breaks above the configured regular hours. Changes appear in Business History.

### Shift requests

Regular staff can open **Shift Requests** even when off duty. Select **Request shift change**, the affected date and current shift, then the proposed shift and a reason. The daily shift defaults to **9:00 AM – 9:00 PM** in Manila time. The overtime threshold is configured separately in **Settings → Inventory & attendance**.

| Request | Employee selects | Manager or owner reviews |
| --- | --- | --- |
| Shift Swap | Another published shift and an eligible partner | Both employees exchange days |
| Shift Replacement | Available cover for the same date and hours | The cover takes the employee’s slot |
| Schedule Change | Another published shift, without a partner | Choose who covers the original shift and who gives up a slot on the proposed date |

Pending requests leave the official schedule intact. Requesters can cancel while pending. Managers and owners can review all pending requests on the **Dashboard** or in **Shift Requests**. Rejection requires a note. Approval validates both rosters again and commits all affected assignments and the decision together. A changed roster, leave, attended shift, open drawer or conflict can block approval. Reject stale requests or ask the requester to cancel and submit an updated request.

Requests apply to regular two-person shifts. An incoming employee also takes over the slot’s training duties. For urgent coverage use **Work Schedules → Emergency reassignment**, select an available employee and enter the reason. This creates a separate management record and leaves pending requests for explicit review. Special arrangements and closed days remain under **Edit team**.

Both swap participants receive an in-app bell notification on approval or rejection. Opening it marks only that employee’s notification as read. **Shift Requests** keeps decisions, **Work Schedules → History** keeps roster versions and **Business History** records who acted. A partner cannot see the requester’s private reason. To try multiple roles in the browser demo, switch accounts within the same browser profile.

## Shop operations

1. Review the product categories and ingredient units before recording initial counts. Use **Inventory → Adjust stock → Count** to record a physical count. Costs are per inventory unit.
2. Create products with required ingredients, packaging and supplies. Optional ingredients are selected in Customize. Additional chargeable products appear as separate lines. Build combos with a combined recipe.
3. Confirm deliveries in Purchases. Receiving posts stock and recalculates weighted average cost. Supplier payments affect funds independently.
4. Sign in using your assigned account, time in and open a cashier shift. Enter the opening float. For dine-in or takeout, type any name or leave it blank. Names stay on the order. The POS does not search or create customer profiles. Delivery requires a name, contact details, an address and a fee. Hold saves a draft. Checkout sends the ticket to the kitchen.
5. In **Orders**, open a ticket to collect its remaining balance. For one payment across a customer's open orders use **Customers → Orders**. The database allocates the payment oldest first. Cash change is the tender less the cash allocation.
6. In **Kitchen Display**, start preparation, mark ready and complete the order. Orders enter Confirmed on checkout. Stock is reserved immediately. The configured stage controls when consumption is posted. A pre-preparation cancellation releases reservations or posts a reversal. A prepared cancellation records waste. For paid cancellations and refunds, actually return the money through the original method before posting the reversal.
7. Approve expenses and waste. For drawer expenses use the currently signed-in open shift. Recurring expense templates support explicit Repeat and approval for each occurrence. Count the drawer, close each shift, then start review, reconcile and finalize the daily Z reading. An owner may reopen a closed day with a reason. The previous snapshot remains in audit history.

## Wallet payments

Verify the amount and reference in the merchant account before checking **Verified in wallet**. Enter the reference in the POS. The app records payments manually.

For every GCash payment, including partial and split payments, choose **Open camera** and photograph the payment confirmation. On phones and tablets, **Open camera** and **Retake** default to the back camera. When no back camera is available, the POS tries the available camera. Include the amount and reference. Keep PINs and balances out of frame. Review the photo and use **Retake** if needed. If camera access fails, allow access and retry or use **Attach photo**. Confirmation requires a photo. Use only example images in the local demo.

The cashier who took the payment, managers and the owner can open **Transactions → Details → View GCash proof**. Receipts and the kitchen display omit the image.

## Accounting choices

- Business dates use Asia/Manila. Close each drawer before midnight. The closing reports group drawers by opening date. No automatic overnight split is implemented.
- Gross sales include delivery fees. Added tax is separate and defaults to zero. Confirmed orders are included on the order date, including unpaid sales. Collections use payment date. Refunds for completed sales use reversal date. Cancellation excludes the original sale, while the reversed collection remains in the cash ledger.
- COGS uses the recipe cost snapshot at order confirmation when consumed. Full precision line costs are summed before rounding the period total. Waste follows approval date. Drawer transfers affect reconciliation and do not change combined business funds.
- The online PostgreSQL function serializes writes per shop, checks the active staff record, resolves current prices, locks changes inside the transaction and deduplicates submission IDs. No negative inventory override is provided.
- Date controls filter history. Active shifts, pending work and outstanding balances can remain visible outside the range. Select a wider period for older order history. The daily closing screen uses the end date of the selected range.
- Excel-compatible exports are UTF-8 CSV files. Browser print also supports saving as PDF. Set the paper size and printer margins in the print dialog.

## Source map

| Location | Purpose |
| --- | --- |
| `src/main.tsx`, `src/lib.ts`, `src/ui.tsx` | Authentication, role-filtered navigation, Supabase access and UI controls |
| `src/Dashboard.tsx`, `src/Reports.tsx` | Dashboard, reports, daily closing and audit history |
| `src/Operations.tsx` | Orders, POS, kitchen, receipts and collections |
| `src/GcashProof.tsx` | GCash camera capture, photo review and retrieval |
| `src/Manage.tsx`, `src/Team.tsx`, `src/Staffing.tsx`, `src/ShiftRequests.tsx` | Catalog, inventory, spending, customers, employees, scheduling, shift changes and approvals |
| `supabase/migrations` | Ordered database definitions and access rules |
| `supabase/functions/employee` | Owner-authorized Supabase Auth invitations |
| `supabase/sample-menu.sql` | Optional example menu and recipes with zero opening inventory |
| `local`, `tests` | Local-only database harness, example transactions and tests |
