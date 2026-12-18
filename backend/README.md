# DataStraw — Smart Roster Management System Backend

Constraint-aware workforce scheduling, coverage validation, conflict classification, bulk CSV/XLSX import, and lifecycle-protected monthly roster management backend built with TypeScript, Express, MongoDB Atlas + Mongoose, Zod, and a pure deterministic scheduling engine.

---

## Architecture Overview

Monorepo using **npm workspaces**:

- `packages/contracts` (`@datastraw/contracts`): Shared Zod request/response schemas, enums, typed DTOs, and canonical error codes.
- `packages/scheduling-engine` (`@datastraw/scheduling-engine`): Pure TypeScript scheduling engine and independent validator with zero Express/Mongoose/network/wall-clock/random dependencies.
- `apps/api` (`@datastraw/api`): Express REST API (`/api/v1`), 17 Mongoose models & indexes, RBAC auth, transactional services, bulk CSV/XLSX import pipeline, deterministic seed script, and Vitest + Supertest integration test suite.

---

## Local Setup & Commands

### Prerequisites
- Node.js 20+ (verified on Node v22.20.0)
- MongoDB Atlas cluster or local MongoDB **Replica Set** (required for multi-document ACID transactions).

### Environment Variables
Copy `.env.example` to `.env` and fill in your values:

```bash
cp .env.example .env
```

Key variables:
- `MONGODB_URI`: MongoDB Atlas SRV connection string or local replica set URI (e.g., `mongodb://127.0.0.1:27017/datastraw?replicaSet=rs0`)
- `JWT_SECRET`: 32+ character signing secret
- `COMPANY_TIMEZONE`: Defaults to `Asia/Kolkata`
- `UPLOAD_MAX_SIZE`: Max upload bytes (default 5MB)
- `SEED_MANAGER_EMAIL`, `SEED_MANAGER_PASSWORD`: Environment-controlled demo seed credentials

### Commands

```bash
# Install workspace dependencies
npm install

# Typecheck all workspaces
npm run typecheck

# Build all workspaces
npm run build

# Seed deterministic demo dataset (32 employees, 15 brands, Scenarios 1-5)
npm run seed

# Start API in development mode
npm run dev

# Start production build
npm run build && npm run start

# Run all unit and integration tests
npm test
```

### MongoDB Replica-Set Requirement
Multi-document ACID transactions are used for roster generation persistence, manual batch edits, publish transitions, atomic monthly version allocation, master-data mutations + impact revalidation, and bulk import commits:
- **MongoDB Atlas**: Replica sets and transactions are enabled by default on all Atlas clusters.
- **Local MongoDB**: Must be started with `--replSet rs0` and initialized (`rs.initiate()`).
- **Automated Tests**: Uses `mongodb-memory-server` (`MongoMemoryReplSet`) with WiredTiger replica-set support.

### Deployment (Render / Node Hosting)
1. Provision a MongoDB Atlas cluster and add the deployment egress IPs (or `0.0.0.0/0` with strong credentials) to Atlas Network Access.
2. Create a Node.js Web Service pointing to this repository:
   - **Build Command**: `npm ci && npm run build`
   - **Start Command**: `npm run start`
   - **Health Check Path**: `/api/v1/health`
3. Set all environment variables from `.env.example` in the provider's environment settings.
4. Run `npm run seed` once as a one-off job if demo data is needed.

---

## Architecture & Design Q&A

### 1. How is the data model designed?
The database uses **17 strict Mongoose collections** (16 core Baseline v1.1 collections + `importJobs` for bulk imports):
- **Org & Workforce**: `pods`, `employees`, `users`, `settings`.
- **Operations & Eligibility**: `brands`, `processes`, `brandProcesses` (unique `(brandId, processId)`), `assignments` (effective-dated primary/backup, `exclusive`, optional `shiftStart`/`shiftEnd`).
- **Calendars & Unavailability**: `workingRules` (company/brand/brand-process whole-rule precedence), `availability` (fixed/preferred weekly offs, unavailable dates), `leaves` (planned/sick/casual/comp_off/other), `holidays` (company/brand/region).
- **Rosters & Governance**: `rosters` (`month` + `version`, `revision` for optimistic concurrency, `inputHash`, `contentHash`, `masterDataRevision`, `stale`), `rosterEntries` (one document per `(rosterId, employeeId, date)` with embedded `allocations[]` — no top-level obsolete `assignmentId`/`brandProcessId`), `conflicts` (fingerprint-deduplicated per roster), `auditEvents` (append-only), `importJobs` (metadata + validation results without storing raw uploaded spreadsheets permanently).
- Business dates are stored strictly as `YYYY-MM-DD` strings and months as `YYYY-MM` strings to avoid timezone drift.

### 2. How does roster generation work?
`generateRoster()` in `@datastraw/scheduling-engine` executes deterministically in four stages:
1. **Demand Generation (`buildDemands`)**: Evaluates each active brand-process for every date in the month using whole-rule precedence (`brand_process` -> `brand` -> `company`, latest `effectiveFrom`, highest `priority`), holiday rules, and post-policy `dateExceptions`.
2. **Weekly-Off Planning**: Splits the month into clipped weeks (`floor(offsPerWeek * daysInMonthClippedWeek / 7)`). Uses MRV (Minimum Remaining Values), forward checking, and deterministic bounded backtracking (capped by `searchBudgetNodes`) to place soft weekly offs where coverage is preserved and `preferredWeeklyOffs` are respected, while enforcing hard `maxConsecutiveWorkDays`.
3. **Joint Date-Wide Allocation (`allocateDateJointly`)**: Solves date-wide allocation across all open demands simultaneously using an augmenting-path matcher with deterministic tie-breaking, respecting exclusivity, daily caps, half-open `Asia/Kolkata` timeline intervals `[startMin, endMin)`, conservative full-day handling for unshifted assignments, and cross-midnight overnight overlaps (`d-1` / `d+1`).
4. **Repair & Independent Validation**: Attempts to recall eligible employees from soft weekly offs for residual gaps, then runs `validateRoster()` independently. Generated rosters always start in `draft`.

### 3. How are single-resource and multi-resource brands handled?
- **Single-resource brands (~80% of portfolio)**: MRV demand sorting naturally prioritizes single-resource demands first because they have zero slack (`eligiblePool - requiredMinStaff <= 0`). Weekly-off forward checking refuses to schedule soft offs on operating days when the sole employee is needed for hard coverage.
- **Multi-resource brands**: Multiple employees share load fairly (balancing monthly work days and preferring primary before backup). If one employee becomes unavailable on a day, the remaining employees automatically cover the requirement when `eligiblePool >= requiredMinStaff`.
- **Cross-brand employees**: `assignableCapacity` is computed via joint date-wide allocation across all brands on that date so shared employees are never double-counted.

### 4. What happens if a sole employee becomes unavailable?
When a single-resource brand's sole employee has an approved leave, comp-off, unavailable date, or fixed weekly off:
- Hard constraints are never violated to fabricate coverage.
- `validateRoster()` emits one canonical `COVERAGE_GAP` blocking conflict for that `(date, brandProcessId)` with `rootCause: 'temporary_unavailability'` (or `'insufficient_eligible'` if no assignment exists), listing the blocked employee and exact reason.
- Structured suggestions are attached (`ASSIGN_BACKUP`, `ADD_ASSIGNMENT`, `CANCEL_OR_SHIFT_LEAVE`, `CLOSE_DAY`), and the roster remains blocked from publishing until resolved.

### 5. How are insufficient staffing and conflicts handled?
Every coverage shortfall produces one canonical conflict per `(date, brandProcessId)` with deterministic fingerprint deduplication and 4-tier root-cause precedence:
1. `insufficient_eligible` (pool smaller than required staffing)
2. `schedule_caused_gap` (joint assignable capacity met requirement, but schedule left it uncovered)
3. `temporary_unavailability` (assigned pool sufficient, but temporarily blocked by leave/unavailability)
4. `allocation_conflict` (individually eligible, but shared-resource exclusivity/shift overlap/daily cap prevents simultaneous allocation)

`mergeConflicts()` preserves status history and automatically marks resolved conflicts as `resolved` when re-validation passes.

### 6. What is automated and what remains under manager control?
- **Automated**: Demand calendar evaluation, eligibility filtering, weekly-off planning, joint cross-brand allocation, gap repair via soft-off recall, independent validation, conflict root-cause classification, impact scope calculation, and revalidation of draft/validated rosters on master-data changes.
- **Manager-controlled**: Approving/rejecting leaves and availability, adding/modifying master data or assignments, applying conflict suggestions (requiring explicit preview & confirmation), manual cell/batch overrides (`locked: true` by default), bulk import commit modes (`create_only` vs `upsert_by_natural_key`, `importValidOnly`), validating, publishing, cloning published rosters, and archiving drafts.

### 7. How will the system scale if the workforce doubles?
- The scheduling engine runs date-by-date joint allocation (`O(D * |Demands| * |Eligible|)` per month) and bounded backtracking; doubling from 32 to ~64-100 employees keeps monthly generation under ~100ms in memory.
- MongoDB queries use targeted compound and effective-date indexes (`{ rosterId, date }`, `{ rosterId, podId, date }`, `{ rosterId, 'allocations.brandProcessId', date }`).
- Bulk imports chunk commits into bounded 500-row batches and coalesce impact revalidation to once per import commit rather than once per row.
- Further scale (500+ employees) can offload long-running generation/imports to an async job queue without changing engine or API contracts.

### 8. What would be improved with one more week?
1. Min-cost max-flow fairness optimizer for equalizing weekend/night shift distribution across months.
2. Async background worker + WebSocket/SSE progress streaming for >5,000-row bulk imports.
3. OpenAPI/Swagger spec auto-generated directly from `@datastraw/contracts` Zod schemas.
4. Expanded property-based fuzz testing (fast-check) across multi-month overnight boundaries.
