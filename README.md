# DataStraw – Smart Roster Management System

A full-stack, constraint-aware workforce scheduling, coverage validation, conflict detection, and monthly roster management platform built with Next.js, TypeScript, Express, MongoDB Atlas, Mongoose, Zod, and a pure deterministic scheduling engine.

---

## Overview

Operations teams managing dedicated single-brand accounts alongside shared cross-brand desks need schedules that enforce operating calendars, approved leaves, weekly-off quotas, shift windows, and minimum staffing without manual spreadsheet errors.

**DataStraw** replaces manual roster spreadsheets with an end-to-end scheduling workflow tailored for Operations Managers, Admins/Owners, Pod Leads, and Employees:

- Models multi-brand, multi-process operations where ~80% of brands rely on dedicated single employees while multi-employee processes share backups and cross-brand floaters.
- Generates deterministic monthly company-wide drafts, exposes Weekly/Monthly/Yearly views, classifies coverage shortfalls into actionable root causes, validates manual overrides in real time across every brand an employee serves, and protects published rosters from accidental mutation.
- Supports multi-tenant organization onboarding, role-based access control, and one-click bulk CSV/XLSX/ZIP workspace setup.

---

## Key Features

### Workforce Management
- Employee directory with pagination, search, pod/status filters, effective employment dates (`startDate`–`endDate`), skills, `maxAssignmentsPerDay`, and soft deactivation.
- Pod management with active pod membership validation and automatic enforcement that pod leads are active members of the pod they lead.

### Brand and Process Management
- Independent CRUD and deactivation for `Brands`, `Processes`, and unique `BrandProcess` operational mappings (`defaultMinStaff`, `priority`).
- Brand coverage and associated process inspection across the monthly calendar.

### Assignment Management
- Effective-dated `Assignment` links connecting employees to `BrandProcess` units with `primary` or `backup` roles, priority ranking, `exclusive` single-brand-per-day flags, and optional `shiftStart`/`shiftEnd` (`HH:mm`).
- Overlap prevention for duplicate active employee + brand-process date ranges and impact analysis on mutation.

### Working Rules and Availability
- Three-tier whole-rule precedence (`brand_process` → `brand` → `company`) with effective-date fallback and priority tie-breaking (`ALL_365`, `HOLIDAY_OFF`, `SUNDAY_HOLIDAY_OFF`, operating weekdays, weekday staffing, date exceptions).
- Employee `Availability` (`fixedWeeklyOffs`, `preferredWeeklyOffs`, `unavailableDates`, approval workflow), `Leaves` (`planned`, `sick`, `casual`, `comp_off`, `other` where only `approved` leaves hard-block), and company/brand/region `Holidays`.

### Monthly Roster Generation
- Company-wide deterministic roster generation (`generateRoster`) with `replaceDraft` semantics and atomic per-month version allocation.
- Configurable weekly-off quotas (`floor(offsPerWeek * daysInMonthClippedWeek / 7)`), `weekStartsOn`, `quotaCountsHoliday`, `maxConsecutiveWorkDays`, MRV + forward-checking bounded search, soft-off recall repair, and `truncated` diagnostics if search node budget is exhausted.

### Coverage Validation
- Independent validator (`validateRoster`) recomputing eligibility, calendar demand openness, minimum staffing, duplicate allocations, shift/overnight timeline overlaps (`Asia/Kolkata`), exclusivity, daily caps, fixed weekly offs, and weekly-off quotas.
- Tracks four distinct coverage metrics per `(date, brandProcessId)`: `assignedPool`, `eligiblePool`, `assignableCapacity` (joint date-wide allocation), and `actualCoverage`.
- Gates publishing on `status === 'validated'`, zero open blocking conflicts, matching `inputHash` and `contentHash`, non-stale `masterDataRevision`, and current revision.

### Conflict Detection
- Deduplicated conflict center grouped by deterministic fingerprints, emitting one canonical conflict per uncovered `(date, brandProcessId)` with 4-tier root-cause classification (`insufficient_eligible`, `schedule_caused_gap`, `temporary_unavailability`, `allocation_conflict`).
- Attached structured suggestions separated into roster-level (`RECALL_FROM_OFF`, `ASSIGN_BACKUP`) and master-data actions (`ADD_ASSIGNMENT`, `CANCEL_OR_SHIFT_LEAVE`, `REDUCE_MIN_STAFF`, `CLOSE_DAY`) with dry-run impact preview before application.

### Manual Editing and Revalidation
- Draft/Validated cell & batch editing with optimistic concurrency (`expectedRevision` / HTTP `409 REVISION_MISMATCH`), dry-run cross-brand impact preview (`dryRun=true`), transactional persistence, automatic entry locking (`locked: true`), and published-roster immutability (requiring cloning to a new draft).

### Bulk Data Import
- **Single-dataset CSV/XLSX import** (`importJobs`) and **One-Click Multi-file / ZIP Workspace Setup** (`importBatches`) across all 10 datasets (`pods`, `employees`, `brands`, `processes`, `brand_processes`, `assignments`, `working_rules`, `availability`, `leaves`, `holidays`).
- Magic-byte file validation, ZIP traversal/encryption/bomb protection, automatic header detection & alias mapping (`joinDate` → `startDate` with dual-column ambiguity detection), circular Pod ↔ Pod Lead reference resolution, cross-file natural-key checks, `create_only` vs `upsert_by_natural_key`, idempotency protection, atomic transaction rollback, individual & all-in-one ZIP template downloads (`/api/v1/imports/templates/bundle`), and formula-escaped CSV error reports.

### Roster Views and Reporting
- Five specialized backend views (`company`, `pod`, `brand`, `process`, `employee`) plus coverage breakdown, version history/diff, Weekly / Monthly / Yearly UI calendar view switching, KPI dashboard, workload/coverage/audit reports, and append-only audit logs.

### Authentication and Access Control
- Open self-registration (`company_owner` auto-creating an organization, or `employee` via single-use expiration-checked invitation codes), JWT authentication with server-side logout invalidation (`tokenVersion`), `bcryptjs` password hashing, rate-limited `/auth` endpoints, strict `organizationId` tenant isolation, and RBAC (`owner`, `admin`, `manager`, `pod_lead`, `employee`, `individual`).

---

## Technology Stack

- **Frontend**: Next.js 16.4.6 (App Router), React 19, TypeScript 5.7, Tailwind CSS 4, `@base-ui/react`, `lucide-react`, `recharts`, `zod`, `react-hook-form`.
- **Backend**: Node.js 20+ (npm workspaces monorepo), Express 4, TypeScript 5.7, Zod, JWT (`jsonwebtoken`), `bcryptjs`, Helmet, CORS, `express-rate-limit`, Pino structured logging.
- **Scheduling Engine**: Standalone pure TypeScript package (`@datastraw/scheduling-engine`) with shared schemas/DTOs (`@datastraw/contracts`).
- **Database**: MongoDB Atlas with Mongoose 8.8.4 (multi-document ACID transactions via replica set).
- **Bulk Import Processing**: `multer`, `csv-parse`, `csv-stringify`, `exceljs`, `jszip`.
- **Testing**: Vitest 2.1, Supertest, `mongodb-memory-server` (WiredTiger single-node replica set).

---

## System Architecture

```mermaid
flowchart LR
  UI["Next.js Frontend<br/>(App Router + Typed API Client)"] -->|"REST /api/v1 (JWT + JSON/Multipart)"| API["Express API Layer<br/>(Auth, RBAC, Validation, Routes)"]
  API --> SVC["Domain & Transaction Services<br/>(Roster, MasterData, Impact, Batch/Job Imports, Audit)"]
  SVC --> ENG["@datastraw/scheduling-engine<br/>(Demand, Allocation, Generate, Validate, Conflicts, Impact)"]
  SVC --> DB[("MongoDB Atlas<br/>20 Collections + Replica Set ACID Transactions")]
  API -.->|"Shared Schemas & DTOs"| CTR["@datastraw/contracts (Zod)"]
  UI -.->|"Aligned Contracts"| CTR
```

---

## Data Model and Relationships

DataStraw persists data across **20 strict Mongoose collections** using `ObjectId` references, `YYYY-MM-DD` business dates, `YYYY-MM` months, and soft deactivation (`status: 'inactive'`):

| Domain | Collections | Key Relationships & Indexes |
|---|---|---|
| **Workforce & Org** | `organizations`, `users`, `invitations`, `pods`, `employees`, `settings` | Users belong to an organization (`organizationId`, email unique); `employees.podId` links to `pods`; optional `pods.podLeadEmployeeId` references an active member of that pod (`employees`); `settings` holds company timezone, weekly-off quotas, search budget, and `masterDataRevision`. |
| **Brand & Eligibility** | `brands`, `processes`, `brandProcesses`, `assignments` | `brandProcesses` enforces unique `(organizationId, brandId, processId)`; `assignments` implements effective-dated many-to-many links between `employees` and `brandProcesses` (`role: primary\|backup`, `exclusive`, optional `shiftStart`/`shiftEnd`). |
| **Calendar & Leaves** | `workingRules`, `availability`, `leaves`, `holidays` | `workingRules` indexes `(organizationId, scopeKey, effectiveFrom, priority)`; `availability` stores fixed/preferred weekly offs and unavailable dates per employee; `leaves` stores leave requests with approval status; `holidays` indexes `(organizationId, date, scopeKey)`. |
| **Rosters & Governance** | `rosters`, `rosterEntries`, `conflicts`, `auditEvents` | `rosters` indexes unique `(organizationId, month, version)` alongside `revision`, `masterDataRevision`, `inputHash`, and `contentHash`; `rosterEntries` stores one document per `(rosterId, employeeId, date)` with embedded `allocations[]` (no legacy top-level `assignmentId`/`brandProcessId`); `conflicts` deduplicates by `(rosterId, fingerprint)`; `auditEvents` is append-only (`updatedAt: false`). |
| **Bulk Imports** | `importJobs`, `importBatches` | Store job/batch status, column mappings, validation counts, row-level errors, and idempotency keys without permanently storing raw spreadsheet files. |

---

## Scheduling and Validation

### Roster Generation & Lifecycle Workflow
1. **Select Month**: Pick target `YYYY-MM` (with optional `replaceDraft` to archive prior unpublished drafts).
2. **Load Context**: Load settings, pods, active employees, brands, processes, brand-process mappings, active assignments, working rules, approved availability, approved/pending leaves, and holidays (including adjacent day boundaries for overnight shift checks).
3. **Build Demands (`buildDemands`)**: Resolve whole-rule precedence (`brand_process` → `brand` → `company`), apply holiday closures and date exceptions, and emit daily staffing demands (`requiredMinStaff`).
4. **Determine Eligibility**: Check active employee status, employment dates, active assignments, fixed weekly offs, approved unavailability, and approved leave/comp-off.
5. **Weekly-Off Planning & Joint Allocation**: Place weekly offs using MRV + forward checking bounded by `searchBudgetNodes`, allocate open demands date-wide jointly (`allocateDateJointly`) so cross-brand floaters are not double-counted, and repair gaps by recalling soft weekly offs where valid.
6. **Independent Validation (`validateRoster`)**: Recompute every hard and soft rule directly from the generated entries and source inputs without trusting generation state.
7. **Conflict Reporting (`mergeConflicts`)**: Persist canonical conflicts with root causes and suggested fixes while automatically marking resolved conflicts.
8. **Manager Review & Manual Edits**: Managers apply dry-run previews, edit cells/batches (`locked: true` by default), adjust master data, or clone published rosters.
9. **Publish Gate**: Publishing requires explicit `POST /validate`, `status === 'validated'`, `blockingConflictCount === 0`, non-stale `masterDataRevision`, and verified `inputHash`/`contentHash`.

### Hard Constraints vs Soft Preferences

| Hard Constraints (Must Pass to Validate & Publish) | Soft Preferences (Ranked / Reported as Warnings) |
|---|---|
| Active employee & within employment start/end dates | Preferred weekly offs (`preferredWeeklyOffs`) |
| Effective active assignment for `(employee, brandProcess, date)` | Month-clipped weekly-off quota when hard coverage conflicts |
| Approved leave, approved comp-off, and approved unavailable dates | Primary role preferred over backup role (`priority`) |
| Fixed weekly offs (`fixedWeeklyOffs`) | Fair balancing of monthly working days across employees |
| Open operating calendar & non-closed holiday/exception dates | |
| Minimum staffing met per open brand-process demand | |
| No shift overlap (including overnight `[start, end)` cross-midnight checks in `Asia/Kolkata`), no exclusivity conflicts, no duplicate allocations, and daily cap respected | |
| `maxConsecutiveWorkDays` limit when configured | |

---

## Engineering Decisions – Assessment Q&A

**Q1. How did you model employees, brands, processes, pods, and their relationships?**

Employees, pods, brands, and processes are separate Mongoose collections scoped by `organizationId`. Each employee belongs to one `Pod` via `podId`, while a `Pod` optionally references an active member as `podLeadEmployeeId`. Brands and processes are linked through a junction collection (`brandProcesses`) enforcing a unique `(brandId, processId)` constraint with process-level `defaultMinStaff` and `priority`. Employee-to-work eligibility is modeled as a many-to-many effective-dated relationship in `assignments` connecting an `employeeId` to a `brandProcessId`, carrying `role` (`primary` or `backup`), `priority`, `exclusive` flag, optional `shiftStart`/`shiftEnd`, and `effectiveFrom`/`effectiveTo`. Rosters store one `rosterEntries` document per `(rosterId, employeeId, date)` with embedded `allocations[]`, supporting employees working across multiple brands cleanly.

**Q2. How does your system generate a roster and determine whether it satisfies the required constraints?**

Generation runs deterministically inside `@datastraw/scheduling-engine` using `generateRoster()`. It builds daily open demands via `buildDemands()`, evaluates per-employee daily hard blocks, splits the month into clipped weeks to plan weekly offs via MRV forward checking (respecting `searchBudgetNodes`), and runs joint date-wide matching (`allocateDateJointly`) so shared resources are never double-counted. It then attempts safe soft-off recall repair. Crucially, the generator never marks a roster valid by itself: `validateRoster()` runs independently over the final entries and raw inputs, verifying eligibility, shift/overnight timeline overlaps, exclusivity, daily caps, weekly-off rules, and distinct daily staffing coverage before updating status and conflicts.

**Q3. How did you handle the difference between single-resource brands and brands with multiple employees?**

There is no separate hardcoded boolean or separate code path for single-resource vs multi-resource brands. Both use the exact same `BrandProcess` demands, `Assignment` links, and joint allocation engine. Single-resource brands naturally have `eligiblePool - requiredMinStaff <= 0`, so MRV ordering schedules their constrained demands first and weekly-off forward checking avoids scheduling soft offs on days with zero spare capacity. Multi-employee processes have positive slack, allowing fair day distribution (primary before backup, sorted by workload) and automatic coverage fallback if one employee takes leave while enough eligible peers remain.

**Q4. What happens when an employee manages all processes for a brand but is unavailable on a required working day?**

The scheduler never violates hard constraints to fabricate coverage numbers. Because fixed weekly offs, approved leaves, comp-offs, and approved unavailable dates hard-block eligibility, that employee is excluded from eligible candidates on the affected date (`eligiblePool = 0`, `assignableCapacity = 0`, `actualCoverage = 0`). `validateRoster()` records an `OFF`/`LEAVE`/`UNAVAILABLE` entry for the employee and emits one canonical `COVERAGE_GAP` blocking conflict for each affected `(date, brandProcessId)` with `rootCause: 'temporary_unavailability'`, naming the blocked employee, reason, and structured actions (`ASSIGN_BACKUP`, `ADD_ASSIGNMENT`, `CANCEL_OR_SHIFT_LEAVE`, `CLOSE_DAY`). Publishing stays blocked until a manager resolves the gap.

**Q5. How does your system handle conflicting requirements or insufficient staffing?**

When any demand falls short of `requiredMinStaff` or a hard constraint is violated, the validator computes canonical conflicts deduplicated by deterministic fingerprints and classifies coverage gaps with four-tier root-cause precedence: `insufficient_eligible` (assigned/eligible pool smaller than demand), `schedule_caused_gap` (capacity existed but remained unassigned), `temporary_unavailability` (pool reduced by leave/weekly-off blocks), and `allocation_conflict` (cross-brand exclusivity, shift overlap, or daily cap contention). `mergeConflicts()` updates open/resolved status across revalidations, exposes dry-run previews for corrective actions, and blocks publishing while `blockingConflictCount > 0`. Unmet soft weekly-off quotas emit non-blocking `warning` conflicts.

**Q6. Which parts of the process did you automate, and which did you leave under human control? Why?**

Calendar resolution, eligibility filtering, joint cross-brand allocation, weekly-off planning, gap repair via soft-off recall, independent validation, conflict root-cause classification, and cross-brand impact recalculation are automated because manually evaluating multi-brand overlaps across 30+ days is error-prone. Operational judgment remains strictly under human manager control: leave/availability approvals, master-data edits, assignment changes, accepting conflict suggestions (after previewing downstream brand impacts), manual cell overrides (locked by default), bulk import confirmation (`create_only` vs `upsert`), validation triggers, cloning, and final publishing—preserving accountability and auditability.

**Q7. If the company doubled its team and brand count, what would you change about your solution?**

To scale cleanly from ~30 employees to 60–100+ employees and doubled brand-process counts: (1) keep targeted compound MongoDB indexes (`{ organizationId, month, version }`, `{ rosterId, employeeId, date }`, `{ rosterId, date }`) and add cursor-based pagination where directory lists grow; (2) move heavy multi-month generation and >500-row batch imports onto an asynchronous job queue/worker using the existing `importBatches` state machine so HTTP requests stay fast; (3) partition `allocateDateJointly` across disconnected employee-brand components per date rather than solving one global bipartite graph; and (4) add Pino timing telemetry on `generateRoster` node expansions and MongoDB slow-query profiling.

**Q8. If you had one additional week to work on this, what would you improve first?**

First, I would replace the greedy tie-breaking repair step with a true min-cost max-flow or integer programming solver inside `@datastraw/scheduling-engine` to optimize weekend fairness and shift preference satisfaction while preserving determinism and hard constraints. Second, I would expand `scheduling-engine` property-based tests around adjacent-month overnight transitions (`D-1` to `D+1` across month boundaries) and concurrent multi-batch API stress tests. Third, I would add Playwright end-to-end browser tests covering the full UI flow (ZIP import → generate → conflict preview/apply → validate → publish → clone) and server-sent progress events for large batch imports.

---

## Installation and Local Setup

### Prerequisites
- **Node.js 20+** and **npm 10+**
- **MongoDB Atlas** cluster (or local MongoDB running with `--replSet rs0` initialized via `rs.initiate()`, required for multi-document ACID transactions)

### 1. Clone and Install Dependencies

```bash
git clone <your-github-repo-url>
cd Roster_Management

# Install backend workspace packages
cd backend
npm install

# Install frontend dependencies
cd ../frontend
npm install
```

### 2. Configure Environment Variables

```bash
# Backend environment
cd backend
cp .env.example .env
# Edit backend/.env with your MONGODB_URI and strong JWT_SECRET

# Frontend environment
cd ../frontend
cp .env.example .env.local
# Ensure NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api/v1
```

### 3. Seed Sample Data (Optional)

```bash
cd backend
npm run seed
```

### 4. Start Backend and Frontend

```bash
# Terminal 1 — Backend API (runs on http://localhost:4000)
cd backend
npm run dev

# Terminal 2 — Frontend UI (runs on http://localhost:3000)
cd frontend
npm run dev
```

### 5. Build, Typecheck, and Test Commands

```bash
# Backend typecheck, build, and Vitest test suites
cd backend
npm run typecheck
npm run build
npm test

# Frontend TypeScript check and Next.js production build
cd frontend
npx tsc --noEmit
npm run build
```

*(Note: No dedicated ESLint script is configured in the `package.json` manifests; TypeScript strict checking (`tsc --noEmit`) serves as the static check across all packages.)*

---

## Environment Variables

### Backend (`backend/.env.example`)

| Variable | Description | Example Placeholder |
|---|---|---|
| `NODE_ENV` | Runtime environment (`development` \| `test` \| `production`) | `development` |
| `PORT` | Express HTTP port | `4000` |
| `MONGODB_URI` | MongoDB Atlas SRV connection string or local replica-set URI | `mongodb+srv://<username>:<password>@<cluster-host>/datastraw?retryWrites=true&w=majority` |
| `JWT_SECRET` | JWT HMAC signing secret (16+ chars, use 32+ chars in prod) | `replace-with-a-strong-random-32-plus-char-secret` |
| `JWT_EXPIRY` | Access token lifetime | `12h` |
| `CORS_ORIGIN` | Comma-separated allowed frontend origins | `http://localhost:3000` |
| `COMPANY_TIMEZONE` | Default scheduling IANA timezone | `Asia/Kolkata` |
| `UPLOAD_MAX_SIZE` | Single-file max upload size in bytes | `5242880` |
| `TEMP_UPLOAD_DIR` | Temporary upload staging directory | `./tmp/uploads` |
| `LOG_LEVEL` | Pino log level | `info` |
| `SEED_MANAGER_EMAIL` | Optional seed script manager email | `manager@datastraw.local` |
| `SEED_MANAGER_PASSWORD` | Optional seed script manager password | `ChangeMe123!` |
| `SEED_POD_LEAD_PASSWORD` | Optional seed script pod lead password | `ChangeMe123!` |
| `SEED_EMPLOYEE_PASSWORD` | Optional seed script employee password | `ChangeMe123!` |

### Frontend (`frontend/.env.example`)

| Variable | Description | Example Placeholder |
|---|---|---|
| `NEXT_PUBLIC_API_BASE_URL` | Backend REST API base URL (including `/api/v1`) | `http://localhost:4000/api/v1` |
| `VITE_API_BASE_URL` | Fallback alias supported by `next.config.mjs` and API client | `http://localhost:4000/api/v1` |

---

## Deployment

### Database — MongoDB Atlas
1. Provision an Atlas cluster (transactions work out-of-the-box on Atlas replica sets).
2. Whitelist Render egress IPs (or configure network access appropriately) and create a dedicated database user.

### Backend — Render (Web Service)
- **Root Directory**: `backend`
- **Build Command**: `npm ci && npm run build`
- **Start Command**: `npm run start`
- **Health Check Path**: `/api/v1/health`
- **Environment Variables**: `NODE_ENV=production`, `MONGODB_URI`, `JWT_SECRET`, `JWT_EXPIRY`, `CORS_ORIGIN=<https://your-vercel-app.vercel.app>`, `COMPANY_TIMEZONE=Asia/Kolkata`.

### Frontend — Vercel (Next.js)
- **Root Directory**: `frontend`
- **Framework Preset**: Next.js
- **Build Command**: `npm run build`
- **Output Directory**: `.next`
- **Environment Variables**: `NEXT_PUBLIC_API_BASE_URL=<https://your-render-service.onrender.com/api/v1>`.

---

## Project Structure

```text
Roster_Management/
├── README.md
├── .gitignore
├── backend/
│   ├── .env.example
│   ├── package.json                  # npm workspaces root (@datastraw/api, contracts, scheduling-engine)
│   ├── tsconfig.base.json
│   ├── docs/API.md
│   ├── apps/api/
│   │   └── src/
│   │       ├── app.ts                # Express setup & /api/v1 router mounts
│   │       ├── server.ts             # MongoDB connection & graceful HTTP startup
│   │       ├── config/               # Env schema, Pino logger, DB transaction helper
│   │       ├── middleware/           # Auth, RBAC, Multer uploads, requestId, error handler
│   │       ├── models/               # 20 strict Mongoose schemas & indexes
│   │       ├── routes/               # 19 Express route modules under /api/v1
│   │       ├── services/             # Auth, org, masterData, roster, impact, reports, audit
│   │       ├── imports/              # CSV/XLSX/ZIP parsers, safe archive extractor, batch & job importers
│   │       ├── seeds/                # Deterministic idempotent demo dataset seeder
│   │       └── tests/                # Vitest + Supertest integration test suites
│   └── packages/
│       ├── contracts/src/            # Shared Zod schemas, enums, DTOs, error codes
│       └── scheduling-engine/src/    # Pure TS engine: calendar, demand, eligibility, allocation, generate, validate, conflicts, impact, hash
└── frontend/
    ├── .env.example
    ├── next.config.mjs
    ├── package.json
    ├── app/                          # Next.js App Router, global CSS, layout metadata
    ├── components/
    │   ├── datastaw/                 # AppShell sidebar, auth UI, roster (Weekly/Monthly/Yearly), conflicts, imports wizard, setup, reports
    │   └── ui/                       # Reusable UI components
    ├── public/                       # Brand favicons & icons
    └── src/services/api/             # Typed REST API client & domain API modules
```

---

## Testing

Automated tests run against **MongoDB Memory Server** (WiredTiger replica set for real transaction testing) via Vitest and Supertest:

```bash
# Run all backend workspaces tests (API + scheduling engine)
cd backend
npm test
```

Latest verified test & build execution (34/34 automated tests passing):
- **`@datastraw/scheduling-engine`**: `src/__tests__/engine.test.ts` — **10/10 tests passing** (determinism, calendars, shift/overnight overlaps, weekly-off quotas, exclusivity, joint allocation, validator edge cases).
- **`@datastraw/api`**: **7/7 test suites, 24/24 tests passing**:
  - `batchImports.test.ts` (9 tests: multi-file CSV/XLSX & ZIP extraction, unsafe ZIP rejection, circular Pod ↔ Pod Lead resolution, `joinDate`/`startDate` ambiguity, transaction rollback on mid-commit failure, idempotent retry, ZIP template bundle download)
  - `bulkImports.test.ts` (4 tests: single-file CSV/XLSX upload, mapping, validation, commits, error reports)
  - `tc31To50.test.ts` (4 tests: Architecture v1.1 revision concurrency, dry-run edits, conflict action preview/apply, contentHash/masterDataRevision gating, budget truncation)
  - `multiTenantAuth.test.ts` (2 tests: owner/employee self-registration, invitations, tenant isolation)
  - `rosterLifecycleAndImpact.test.ts` (2 tests: draft → validated → published, clone, replaceDraft, seed scenarios)
  - `masterDataAndAuth.test.ts` (2 tests: auth/RBAC, pod lead integrity, assignment overlap validation)
  - `e2eIntegration.test.ts` (1 test: full end-to-end REST workflow)
- **`frontend`**: `npx tsc --noEmit` and `npm run build` (Next.js production build) passing with zero TypeScript errors. *(No automated frontend unit/browser test suite is configured.)*

---

## Future Improvements

- Weighted fairness optimization across weekend and overnight shifts using min-cost max-flow or constraint programming.
- Asynchronous background job queue with SSE/WebSocket progress streaming for ultra-large (>1,500-row) batch imports and multi-month roster generations.
- Auto-generated OpenAPI 3.1 / Swagger specification derived directly from `@datastraw/contracts` Zod schemas.
- Automated Playwright end-to-end UI tests covering multi-step browser workflows.

---

## License

No `LICENSE` file is currently present in this repository. All rights reserved by the repository author unless a license is added later.
