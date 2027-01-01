# La Milano Attendance & Salary

Attendance, employee, advance, outlet, access, payroll, audit, and Excel-reporting workspace for La Milano Pizzeria's ten outlets.

## Windows Desktop App

An Electron wrapper for the hosted website is available for Windows. It loads
the live site without bundling the website frontend. See
[README-DESKTOP.md](./README-DESKTOP.md) for installation, testing, NSIS build,
and GitHub Releases auto-update steps.

## Requirements

- Node.js 22 or newer and npm
- MongoDB Atlas access for the configured database

## Install and Configure

```powershell
npm install
if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }
```

Fill in `.env.local`. The real database password and OAuth secrets must remain local; `.env.local` is ignored by Git.

```dotenv
MONGODB_URI=mongodb+srv://<USERNAME>:<URL_ENCODED_PASSWORD>@<CLUSTER_HOST>/<DATABASE_NAME>?retryWrites=true&w=majority&appName=la-milano-attendance
MONGODB_DB=your_database_name
AUTH_SECRET=<random-secret>
NEXTAUTH_URL=
ADMIN_USERNAME=<initial-admin-username>
ADMIN_PASSWORD=<unique-password-at-least-10-characters>
BOOTSTRAP_ADMIN_EMAIL=<admin-email-used-by-the-app>
BOOTSTRAP_ADMIN_NAME=<admin-display-name>
BUSINESS_TIMEZONE=Asia/Kolkata
STORAGE_PROVIDER=imagekit
IMAGEKIT_PUBLIC_KEY=
IMAGEKIT_PRIVATE_KEY=
IMAGEKIT_URL_ENDPOINT=
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
S3_ENDPOINT=
S3_REGION=
S3_BUCKET=
S3_ACCESS_KEY=
S3_SECRET_KEY=
STORAGE_SIGNED_URL_EXPIRY=600
MAX_FILE_SIZE_MB=10
```

Replace every MongoDB URI placeholder with your Atlas values, and keep its database name consistent with `MONGODB_DB`. Encode special characters in the MongoDB username and password for use in a URI. Set `NEXTAUTH_URL` to the local URL for development and to the canonical site URL in the deployment environment. Keep it server-side; do not expose it or database settings through `next.config.ts`'s `env` option or `NEXT_PUBLIC_` variables. Generate an Auth.js secret with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

### Private Employee Documents

Employee documents are stored privately through the server-side storage service. Choose one provider with `STORAGE_PROVIDER`; provider credentials must never use `NEXT_PUBLIC_` names:

- **ImageKit (default):** set `IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, and `IMAGEKIT_URL_ENDPOINT`.
- **Cloudinary:** get the cloud name and API credentials from Cloudinary Console → Settings → API Keys. Set `STORAGE_PROVIDER=cloudinary`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`. Assets use Cloudinary's authenticated delivery type and expiring signed download URLs.
- **S3-compatible:** set `STORAGE_PROVIDER=s3`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, and `S3_SECRET_KEY`. Leave `S3_ENDPOINT` blank for AWS S3; set it to the provider endpoint for Cloudflare R2 or Backblaze B2.
- **Local development:** set `STORAGE_PROVIDER=local` and keep `AUTH_SECRET` configured. Files are stored outside the public directory in `.storage/employee-documents/`.

The selected provider's required configuration is validated when the Node.js server starts. `STORAGE_SIGNED_URL_EXPIRY` defaults to 600 seconds (maximum 3600); `MAX_FILE_SIZE_MB` defaults to 10 (allowed range 1–10). Private employee documents accept JPG, JPEG, PNG, WEBP, PDF, and DOCX files; the API validates file type and size, authorizes each view/download, and returns temporary links. Existing GridFS files continue to use their original storage and can still be viewed.

Switching providers changes where **new** uploads go; previously uploaded documents retain their recorded provider and continue to be served from it. To manually switch to Cloudinary during an outage, add its credentials to the server environment, set `STORAGE_PROVIDER=cloudinary`, then restart or redeploy. Keep the old provider credentials available while old files still depend on that provider. Changing providers does not copy existing files or automatically fail over reads/uploads. Verify a configured provider with `npm run storage:smoke`; this uploads a temporary PDF, checks its signed URL and downloaded bytes, then deletes it. The command performs a real upload/delete against the selected provider.

The app uses a local username/email and password sign-in backed by MongoDB. Admin usernames may be any non-empty text, including an email address, up to 254 characters. Admin passwords must be at least 10 and at most 1024 characters; they are SHA-256 pre-hashed and then bcrypt-hashed before storage so passwords longer than bcrypt's 72-byte input limit work. Existing bcrypt password hashes remain verifiable. The `ADMIN_PASSWORD` value is used only to initialize an admin without existing credentials. Keep `.env.local` private and choose a unique password.

### Optional Redis

Set `REDIS_ENABLED=false` in `.env.local` to keep Redis disconnected. When you want to connect it, set `REDIS_ENABLED=true` and provide `REDIS_URL` from your provider. For Redis Cloud, open the database's **Connect** panel and use the URL from its Redis CLI command, removing the `redis-cli -u ` prefix. URL-encode special characters in the password. Keep this value server-side; do not use a `NEXT_PUBLIC_` prefix. If `REDIS_ENABLED` is unset, the existing behavior is preserved: Redis connects only when `REDIS_URL` is set. Verify a connection with `npm run redis:smoke`; the check writes and removes a temporary key.

MongoDB remains the source of truth for attendance, employee, and payroll records. This connection setup does not move or cache application data.

## Safe Database Setup

The setup command connects only to the configured database. It does not drop collections or remove records. It normalizes existing email and employee-code values, adds query and uniqueness indexes, removes the obsolete unique `attendance(employeeId, date)` index left by the former per-employee attendance schema, inserts default payroll settings only when absent, and inserts missing inactive `OUT01`-`OUT10` placeholders only when their code is absent.

```powershell
npm run setup:db
```

If a unique index conflicts with existing records, setup stops with the index name. Review and resolve duplicate data or an incompatible existing index manually; do not drop production data to make setup pass. Run setup again after correction. Confirm Atlas network access and grant the database user read/write access to the configured database. After deploying a change that alters attendance persistence, run this setup command against the same database used by the app so legacy indexes are migrated.

The application uses the existing collections: `users`, `outlets`, `employees`, `employeeFaceTemplates`, `kioskDevices`, `attendance`, `attendancePunches`, `advances`, `loans`, `salaryRecords`, `accessPermissions`, `auditLogs`, `settings`, and `roles`. Attendance is stored as one date/outlet document with employee entries; this supports an atomic submit/lock transition.

Voucher workflows use the `vouchers`, `voucherSignatures`, `voucherSequences`, and `voucherRateLimits` collections. Manually created voucher numbers are assigned automatically in an independent sequence per outlet, continuing after existing numeric vouchers; imported voucher numbers are preserved. After deploying voucher support, run `npm run setup:db` against the application's database to create the per-outlet voucher-number uniqueness and query/rate-limit indexes. The setup command is additive and does not delete voucher records.

## Employee Sheet Import and Outlet Attendance

From **Employees → Import employee sheet**, a `MAIN_ADMIN` can preview and import CSV or `.xlsx` files (up to 5 MB and 500 workers). Map the sheet headings to employee fields and choose the destination outlet. Employee code is the unique match key: matching workers at that outlet are updated; new codes are added. Rows are fully validated before writes, and duplicate codes or codes owned by another outlet are rejected. The importer never evaluates spreadsheet formulas: in sheet mode it reads Excel's last saved formula result; missing results can be entered manually. In app-payroll mode, formula cells are ignored and their monthly base salary must be entered manually; the existing app payroll rules calculate pay from attendance and salary settings. CSV files contain values only. PDF and legacy `.xls` files are not supported.

For example, a sheet can include `Employee Code`, `Full Name`, `Date of Joining`, `Designation`, `Mobile`, and `Monthly Base Salary`; other supported optional headings include `PF Enabled`, `Employee PF %`, `Employer PF %`, `ESI Enabled`, `Employee ESI %`, and `Notes`. Salary calculations use the app's fixed 30-day basis.

## Vouchers

Outlet users can create and submit vouchers from **My vouchers**; draft, submitted, approved, and rejected states are outlet-scoped, and submitted vouchers are locked for editing. A `MAIN_ADMIN` reviews submissions from **Voucher approvals**, may approve or reject them, and manages the shared approver signature. Only approved vouchers can be printed or saved as PDF. The **Vouchers Excel** report supports outlet, date, status, source, and voucher-number filters, with consolidated and outlet-wise workbook/ZIP layouts.

`MAIN_ADMIN` can also import `.xlsx` files from **Import vouchers**. Download the template, validate the workbook, review row errors, and import valid rows; an Excel error report is available for invalid rows. The importer accepts the template's friendly headings, including `Outlet Code`, `Voucher No`, `Date`, `Received From`, and `Amount`.

Create an account from **Access management** using the person's email and password, assign its outlet or outlets, and select a designation or configure custom permissions. A `MAIN_ADMIN` can reset an account password from its **Password** action; the existing password cannot be viewed because credentials are stored as one-way hashes. An `OUTLET_USER` can be assigned one active outlet; other staff roles can be assigned multiple outlets. The permissions granted by a designation control which dashboard, attendance, employee, advances, salary, and report pages/actions the account can use. Updating a designation updates the permissions for all accounts assigned to it. Outlets, Access management, and global Settings remain `MAIN_ADMIN`-only. The confirmation on **Submit & lock** saves the outlet's attendance to the master attendance record; only an authorized administrator can unlock a submitted sheet.

## Face Attendance Kiosk

Employee shift start/end times are configured from the employee detail page. The **Manage employee shifts** permission (or `MAIN_ADMIN`) is required to edit them. A face check-in not recorded by shift start plus 30 minutes is marked absent by the secured scheduler on its next minute run; employees without configured shifts are skipped. Existing attendance entries, including `WO`, `HD`, and submitted records, are not overwritten.

Enroll each employee's face once from the employee detail page using **Manage face enrollment** permission and the employee's explicit consent: open the camera, capture and enroll, then stop. Then create an outlet-scoped kiosk device from **Attendance kiosks** as `MAIN_ADMIN`. A device token is shown only once; store it only on the assigned kiosk and revoke the device if the token is lost. Open `/kiosk` on that device and enter its token once. Keep the page open: the camera starts automatically and continuously scans. At shift start, the employee only needs to stand in front of the camera; a recognized face automatically checks them in without pressing a button or blinking. After the configured shift end, they must show their face again to automatically check out. Check-out before shift end is rejected by the server. The kiosk matches only active enrolled employees belonging to that device's outlet. Camera frames remain in the browser; the app stores only an AES-256-GCM encrypted face descriptor and a consent record. Enrollment can be deleted from the employee detail page. The bundled model weights (pinned from `vladmandic/face-api` revision `189226d63aabb48cb40776fd1c453ebc0fa722f1`) and their MIT license are in `public/face-models`; the browser loads them from this app rather than sending camera images to a third party.

Configure two additional server-only secrets in every environment that runs kiosks:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Use the first value for `KIOSK_ENCRYPTION_KEY` and the second for `CRON_SECRET`. Back up `KIOSK_ENCRYPTION_KEY` securely: changing it makes existing face templates unreadable, so employees must be re-enrolled. Configure an external scheduler to send an HTTPS `POST` to `/api/cron/attendance-absences` every minute with `Authorization: Bearer <CRON_SECRET>`. The endpoint returns `503` until `CRON_SECRET` is configured and `401` for an invalid token. A minute-based external scheduler is required; a once-nightly job cannot meet the 10:31 absence rule.

Face matching alone is not strong anti-spoof authentication. Keep the kiosk physically supervised and provide manual attendance as an accessible fallback. Do not treat face matching alone as proof of identity.

## First Administrator

After filling in the database URI and the initial admin username/password, set the admin email and display name in `.env.local`, then run:

```powershell
npm run bootstrap:admin
```

This creates or promotes only that email's admin record and initializes its username/password on the first credential migration. It refuses to replace a different active `MAIN_ADMIN` and does not reset credentials on later runs. Sign in with `ADMIN_USERNAME` and `ADMIN_PASSWORD`. After sign-in, change them from **Settings → Admin login credentials**; changes are hashed and saved in MongoDB Atlas. Clear bootstrap and initial password values from deployment environments where they are not needed.

All subsequent invitations, designation templates, role/outlet assignments, and custom permissions are managed in **Access management** by a `MAIN_ADMIN`. Designations can be reused across accounts and outlets. Staff grants cannot include global settings, access management, outlet management, or audit permissions.

## Run and Check

```powershell
npm run dev
npm test
npm run lint
npm run build
```

Open ``. The sign-in page is available without database configuration, but sign-in and protected data require the environment above. The live dashboard is database-backed and respects assigned outlets. Dashboard users can choose an outlet and business date; Net payroll is accrued from submitted attendance through that date, including configured half-day/week-off rules and approved unclaimed advances. Missing or unsubmitted attendance is not counted as an absence. Employee attendance on the dashboard can be filtered by employee and this-month, last-month, or custom dates, then downloaded as Excel or CSV when report export is permitted. **Reports & exports** provides the same Excel and CSV formats for available report types.

## Payroll Policy

For the Monthly salary page workflow, statuses, permissions, and CSV download, see [Monthly Salary Page Guide](./MONTHLY-SALARY-GUIDE.md).

- All salary calculations use a fixed 30-day divisor, regardless of the calendar month's length: daily rate = monthly base salary ÷ 30.
- In a complete monthly settlement, an employee employed for the full month starts with 30 payable units even in a 28- or 29-day month. Each unpaid absence deducts one unit (1/30 of monthly base salary), and each half-day deducts half a unit. Every week-off is paid in full. Earnings are capped at the monthly base salary.
- For incomplete live periods, only submitted attendance is accrued; missing or unsubmitted dates are not treated as absences. Employees joining or leaving during a month are prorated for their eligible employment days.
- Current date and month defaults use `Asia/Kolkata`. For example, with a ₹15,000 monthly salary, the daily rate is ₹500 in every month: a present day and a week-off each pay ₹500, a half-day pays ₹250, and an unpaid absence deducts ₹500 in a complete monthly settlement.
- Employee PF is deducted from net pay only when enabled on that employee. Employer PF is tracked separately and is not deducted from employee net pay.
- Employee ESI is deducted only when enabled for that employee; the default employee contribution rate is 0.75%, and administrators can set the employee-specific rate. Employer ESI is not calculated.
- Only approved, unclaimed advances are deducted. Payroll generation claims advances in the same MongoDB transaction as salary record creation, and unique indexes prevent duplicate employee/month records.
- `MAIN_ADMIN` can record an employee/outlet loan and its outstanding balance on **Loans**. Loan repayment is entered manually as a draft payroll adjustment; it cannot exceed the outstanding amount and reduces the loan balance in the same transaction as the payroll deduction.
- Generated records snapshot employee inputs and policy rules. Draft adjustments require a reason and are audited; approved and paid records cannot be silently recalculated.
- No tax, statutory, or legal deduction assumptions are included. Configure the organization's approved policy with its payroll administrators.

## Roles and Data Boundaries

- `MAIN_ADMIN` can administer all outlets and features.
- `CO_ADMIN` accesses assigned outlets and only permissions explicitly granted to the account or through its designation.
- `OUTLET_USER` is assigned one active outlet and gets the dashboard/attendance permissions by default for legacy accounts without a designation; a custom permission set or designation controls its available pages and actions.
- Outlet and permission checks run on the server for each protected operation. Inactive outlets reject new attendance while historical records remain available to authorized administrators.

## Before Production

Never paste database credentials, admin passwords, or authentication secrets into source control or browser code. Atlas setup, initial admin bootstrap, and database-backed authentication require valid local environment values.