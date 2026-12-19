# DataStraw — Smart Roster Management System

> A constraint-aware workforce scheduling platform for managing monthly rosters, operational coverage, employee availability, and scheduling conflicts across multiple brands, processes, and pods.

[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue)](https://www.typescriptlang.org/)
[![Next.js](https://img.shields.io/badge/Next.js-16-black)](https://nextjs.org/)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-green)](https://nodejs.org/)
[![MongoDB](https://img.shields.io/badge/Database-MongoDB%20Atlas-brightgreen)](https://www.mongodb.com/atlas)
[![Tests](https://img.shields.io/badge/Tests-34%20reported%20passing-success)](#testing)

**Assessment:** DataStraw Tech Internship — Smart Roster Management System  
**Project status:** [Update: In Development / Deployed / Submitted]  
**Repository:** [Add GitHub repository URL]  
**Live application:** [Add deployed application URL]  
**Demo video:** [Add 3–5 minute walkthrough URL]  
**Author:** [Your full name]  
**LinkedIn:** [Add LinkedIn profile URL]

---

## Table of contents

- [1. Overview](#1-overview)
- [2. The problem](#2-the-problem)
- [3. Solution](#3-solution)
- [4. Key features](#4-key-features)
- [5. Scheduling engine](#5-scheduling-engine)
- [6. Architecture](#6-architecture)
- [7. Data model](#7-data-model)
- [8. Roster lifecycle](#8-roster-lifecycle)
- [9. Conflict detection](#9-conflict-detection)
- [10. Technology stack](#10-technology-stack)
- [11. Project structure](#11-project-structure)
- [12. Installation and local setup](#12-installation-and-local-setup)
- [13. Environment variables](#13-environment-variables)
- [14. Testing](#14-testing)
- [15. Deployment](#15-deployment)
- [16. Assessment questions and engineering decisions](#16-assessment-questions-and-engineering-decisions)
- [17. Security and data integrity](#17-security-and-data-integrity)
- [18. Limitations and future improvements](#18-limitations-and-future-improvements)
- [19. Documentation](#19-documentation)
- [20. License](#20-license)

---

## 1. Overview

DataStraw Smart Roster Management System is a full-stack workforce scheduling application designed for customer experience and operations teams managing multiple D2C brands.

It replaces spreadsheet-driven roster planning with a centralized system that models employees, operational pods, brands, processes, assignments, working calendars, availability, and leave records.

The central challenge is not displaying a calendar. It is generating a roster that satisfies client-specific operating requirements while respecting employee availability and avoiding resource conflicts.

The system uses a deterministic TypeScript scheduling engine to prepare monthly rosters, allocate employees across brand-process requirements, independently validate the result, and explain unresolved coverage gaps.

### What the platform supports

- Centralized workforce, pod, brand, process, and assignment management.
- Configurable operating calendars and minimum staffing requirements.
- Employee weekly offs, availability, approved leaves, and comp-offs.
- Company-wide monthly roster generation.
- Cross-brand and cross-process resource allocation.
- Independent coverage validation and conflict detection.
- Manual roster editing with downstream impact analysis.
- Draft, validated, published, and versioned roster workflows.
- Role-based access control and organization-level data isolation.
- CSV, XLSX, and ZIP-based bulk workspace imports.

### Screenshots

Add genuine screenshots from the running application here. Suggested screenshots:

| Screen | What it should demonstrate |
|---|---|
| Dashboard | Workforce and roster overview |
| Workforce | Employee and pod management |
| Brand configuration | Brand-process assignments and operating rules |
| Roster calendar | Monthly or weekly employee schedules |
| Conflict centre | Coverage gaps, root causes, and suggested actions |
| Import workflow | CSV/XLSX/ZIP workspace setup |

Example Markdown image syntax:

```md
![Roster dashboard](docs/images/dashboard.png)
```

---

## 2. The problem

Operations teams may manage 30 or more employees distributed across brands, processes, and operational pods. Their staffing structure is not uniform:

- Most brands are managed by one dedicated employee handling all assigned processes.
- Other brands require two or three employees, sometimes split across different processes.
- Multiple employees may share responsibility for the same process.
- Employees may be assigned across multiple brands or processes.
- Different brand-process combinations may operate seven days a week, close on public holidays, or have Sundays and holidays off.

A roster must account for these differences alongside weekly offs, public holidays, planned leaves, comp-offs, employee availability, and minimum staffing requirements.

A change to one employee's availability can affect several brands. A schedule that looks complete at the employee level can still leave a client process without coverage.

**The objective is therefore to solve a constraint-aware resource allocation problem, not merely digitise a spreadsheet.**

---

## 3. Solution

DataStraw models operational demand at the brand-process-date level and employee eligibility at the employee-date level.

For each required working day, the scheduling engine determines:

1. Whether the brand-process is operational.
2. How many employees are required.
3. Which assigned employees are eligible and available.
4. Whether those employees can be allocated without violating other responsibilities or shift constraints.
5. Whether the resulting roster satisfies all mandatory rules.

The generated roster is independently validated. If the available workforce cannot satisfy a requirement, the system records a conflict instead of presenting an invalid schedule as successful.

### Design principles

- **Correctness before convenience:** coverage and hard constraints take priority over preferences.
- **Deterministic results:** identical inputs and options produce reproducible scheduling results.
- **Independent validation:** the generator does not certify its own output.
- **Configuration over hardcoding:** new brands, processes, employees, and rules should be manageable through the application.
- **Human accountability:** managers retain control over approvals, manual overrides, conflict resolution, and publication.
- **Traceability:** roster versions, revisions, and audit events preserve operational history.

---

## 4. Key features

### 4.1 Workforce and pod management

- Employee directory with search, pagination, pod and status filters.
- Employee identifiers, skills, employment dates, and scheduling attributes.
- Active and inactive employee states.
- Pod creation and management.
- Pod lead membership validation.
- Soft deactivation to preserve historical references.

### 4.2 Brand and process management

- Independent management of brands and processes.
- Brand-process mappings through a dedicated relationship collection.
- Process-level default staffing and priority.
- Different operating requirements for processes within the same brand.

### 4.3 Resource assignments

Assignments connect an employee to a brand-process for an effective date range.

An assignment can include:

- Primary or backup role.
- Allocation priority.
- Exclusive assignment flag.
- Optional shift start and end times.
- Effective-from and effective-to dates.

The system supports employees working across multiple brands and processes, subject to configured exclusivity, shift overlap, and daily assignment constraints.

### 4.4 Working rules and availability

Supported operating patterns include:

- `ALL_365` — all days, including Sundays and holidays.
- `HOLIDAY_OFF` — daily operations except public holidays.
- `SUNDAY_HOLIDAY_OFF` — Sundays and public holidays closed.
- `CUSTOM` — configurable operating weekdays and holiday treatment.

Rules can be scoped to the company, a brand, or a brand-process. Effective dates and priority determine which applicable rule is selected.

Employee scheduling data includes:

- Fixed weekly offs.
- Preferred weekly offs.
- Approved unavailable dates.
- Planned and approved leaves.
- Approved comp-offs.
- Optional maximum consecutive working days.

Only approved leave and approved unavailability block scheduling. Pending requests remain visible without being treated as approved absences.

### 4.5 Monthly roster generation

- Company-wide monthly roster generation.
- Deterministic scheduling.
- Configurable weekly-off quotas.
- Constraint-aware allocation across brands and processes.
- Bounded search with diagnostics.
- Soft-off recall repair when coverage requires it.
- Independent post-generation validation.

### 4.6 Coverage validation

The platform tracks separate coverage values for each required brand-process-date:

- `assignedPool` — employees assigned to the operational requirement.
- `eligiblePool` — employees who pass eligibility checks.
- `assignableCapacity` — capacity available after considering joint allocation constraints.
- `actualCoverage` — distinct employees actually allocated.

This distinction helps explain why a process is under-covered instead of reporting only a generic shortage.

### 4.7 Conflict centre

Conflicts are deduplicated using deterministic fingerprints and include information such as:

- Date and affected brand-process.
- Required and actual staffing.
- Severity and blocking status.
- Root cause.
- Relevant employee or allocation details.
- Suggested corrective actions.

Suggested actions include backup assignment, adding an assignment, changing leave, reducing staffing requirements, or closing a day where operationally appropriate.

Suggestions can be previewed before application.

### 4.8 Manual editing and impact analysis

Managers can edit draft or validated roster entries and preview the impact of changes.

- Manual changes are locked by default.
- Optimistic concurrency protects against stale edits.
- Changes are revalidated across all affected brand-processes.
- Published rosters are immutable.
- Published schedules can be cloned into a new draft for subsequent changes.

### 4.9 Bulk workspace import

The import system supports CSV, XLSX, and ZIP-based multi-file workspace setup across these datasets:

`pods`, `employees`, `brands`, `processes`, `brand_processes`, `assignments`, `working_rules`, `availability`, `leaves`, and `holidays`.

Import capabilities include header detection, column aliases, row-level validation, natural-key checks, idempotency protection, and transaction-backed commit workflows.

ZIP handling includes archive safety checks. Import error reports are designed to escape spreadsheet formula content.

### 4.10 Views and reporting

The system provides five roster perspectives:

- Company-wide.
- Pod-wise.
- Brand-wise.
- Process-wise.
- Employee-wise.

The UI also supports Weekly, Monthly, and Yearly calendar view switching, alongside coverage summaries, roster history, reports, and audit information.

### 4.11 Authentication and access control

The application includes:

- Organization onboarding.
- User registration and employee invitation flows.
- JWT-based authentication.
- Password hashing using `bcryptjs`.
- Server-side logout invalidation through token versioning.
- Role-based access control.
- Organization-level tenant isolation.

Roles documented by the implementation include `owner`, `admin`, `manager`, `pod_lead`, `employee`, and `individual`.

---

## 5. Scheduling engine

The scheduling engine is implemented as a standalone, deterministic TypeScript package:

`@datastraw/scheduling-engine`

It receives plain input data and returns plain results. It does not depend on Express, Mongoose, database access, or framework-specific services.

### 5.1 Generation pipeline

```mermaid
flowchart TD
    A[Load monthly scheduling inputs] --> B[Resolve operating rules]
    B --> C[Build daily staffing demands]
    C --> D[Determine employee eligibility]
    D --> E[Plan weekly offs]
    E --> F[Joint date-wide allocation]
    F --> G[Attempt safe gap repair]
    G --> H[Independent validation]
    H --> I{Blocking conflicts?}
    I -->|Yes| J[Save draft with conflicts]
    I -->|No| K[Save validated roster]
    J --> L[Manager review and correction]
    K --> M[Manager publication]
    L --> H
```

### 5.2 Demand calculation

The engine resolves the applicable operating rule for each brand-process and date.

Rule precedence is:

1. Brand-process rule.
2. Brand rule.
3. Company rule.

Within the same scope, the latest applicable `effectiveFrom` takes precedence, with priority used as a tie-breaker.

The resolved rule determines whether the process is open and the minimum number of employees required.

### 5.3 Employee eligibility

An employee must satisfy the applicable hard eligibility conditions, including:

- Active employee status.
- Valid employment date range.
- Effective active assignment.
- No approved blocking leave or comp-off.
- No approved unavailable date.
- No fixed weekly-off conflict.
- No incompatible shift, exclusivity, or daily-cap constraint.

Preferred weekly offs and other soft preferences are considered without silently overriding mandatory coverage requirements.

### 5.4 Weekly-off planning and allocation

The generation process uses:

- Minimum Remaining Values (MRV) ordering.
- Forward checking.
- Bounded search using a node budget.
- Joint date-wide allocation to avoid double-counting employees assigned across brands.
- Safe repair by recalling eligible soft weekly offs when required.

Search diagnostics record explored nodes and whether the configured budget was exhausted.

### 5.5 Independent validation

`validateRoster()` independently evaluates the generated entries against the source inputs.

It checks coverage, eligibility, duplicate allocations, shift and overnight overlaps, exclusivity, daily assignment limits, weekly-off rules, and configured consecutive-work-day constraints.

**A roster is not considered publishable merely because generation completed.** It must pass validation and satisfy the publication gate.

### Hard constraints and soft preferences

| Hard constraints | Soft preferences / warnings |
|---|---|
| Active employee and employment dates | Preferred weekly offs |
| Valid effective assignment | Fair distribution of working days |
| Approved leave and unavailability | Primary assignment preference |
| Fixed weekly offs | Weekly-off quota when configured as soft |
| Operating calendar and holiday closures | Other configured preferences |
| Minimum required staffing | |
| Shift overlap and exclusivity checks | |
| Configured hard consecutive-day limits | |

---

## 6. Architecture

DataStraw follows a modular monolith architecture organized as an npm-workspaces monorepo.

The application has two deployable parts:

- **Frontend:** Next.js application, deployed independently.
- **Backend:** Express API, which invokes the scheduling engine in-process.

Shared TypeScript contracts help keep frontend requests and backend responses aligned.

### High-level architecture

```mermaid
flowchart TD
    UI[Next.js Frontend]
    API[Express REST API]
    AUTH[Authentication and RBAC]
    SVC[Domain and Transaction Services]
    SNAP[Snapshot Builder]
    ENG[Pure TypeScript Scheduling Engine]
    DB[(MongoDB Atlas)]
    CTR[Shared Zod Contracts]

    UI -->|HTTPS / JSON / JWT| API
    API --> AUTH
    AUTH --> SVC
    SVC --> SNAP
    SNAP --> DB
    SVC --> ENG
    ENG --> SVC
    SVC --> DB
    UI -.-> CTR
    API -.-> CTR
```

### Layer responsibilities

| Layer | Responsibility |
|---|---|
| Frontend | Screens, filters, roster calendar, conflict presentation, and user interactions |
| Routes and controllers | HTTP routing, request parsing, schema validation, and response handling |
| Services | Business use cases, transactions, orchestration, audit, and impact handling |
| Repositories | Mongoose queries, indexes, and persistence operations |
| Snapshot builder | Loads and maps database records into engine input |
| Scheduling engine | Demand calculation, eligibility, allocation, generation, validation, conflicts, and impact analysis |
| MongoDB | Persistence, indexes, and transaction-backed data integrity |

The frontend displays server-confirmed coverage and conflict information; it does not independently invent scheduling outcomes.

---

## 7. Data model

The data model separates operational entities and uses references to represent their relationships.

### Core relationships

```mermaid
erDiagram
    POD ||--o{ EMPLOYEE : contains
    BRAND ||--o{ BRAND_PROCESS : defines
    PROCESS ||--o{ BRAND_PROCESS : participates_in
    EMPLOYEE ||--o{ ASSIGNMENT : receives
    BRAND_PROCESS ||--o{ ASSIGNMENT : staffed_by
    EMPLOYEE ||--o{ AVAILABILITY : has
    EMPLOYEE ||--o{ LEAVE : requests
    ROSTER ||--o{ ROSTER_ENTRY : contains
    EMPLOYEE ||--o{ ROSTER_ENTRY : scheduled_in
    ROSTER_ENTRY ||--o{ ALLOCATION : includes
```

### Collection groups

| Domain | Collections |
|---|---|
| Organization and workforce | `organizations`, `users`, `invitations`, `pods`, `employees`, `settings` |
| Brands and assignments | `brands`, `processes`, `brandProcesses`, `assignments` |
| Calendar and availability | `workingRules`, `availability`, `leaves`, `holidays` |
| Roster governance | `rosters`, `rosterEntries`, `conflicts`, `auditEvents` |
| Imports | `importJobs`, `importBatches` |

The README's current implementation inventory is 20 collections. Confirm the final collection count against the actual Mongoose model registrations before submission.

### Important modelling decisions

- Employees, brands, processes, and pods are separate entities.
- `brandProcesses` models the many-to-many relationship between brands and processes.
- `assignments` models effective-dated employee-to-brand-process relationships.
- A roster entry represents one employee on one date.
- A roster entry can contain multiple allocations, allowing one employee to cover multiple eligible responsibilities on the same day.
- Coverage is derived from validated allocations rather than maintained as an independent counter.
- Business dates use `YYYY-MM-DD` strings to avoid timezone-induced date shifts.

---

## 8. Roster lifecycle

The roster lifecycle separates generation, validation, publication, and subsequent changes.

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Validated: Validation passes
    Draft --> Draft: Conflicts remain
    Validated --> Draft: Manual edit or revalidation failure
    Validated --> Published: Publish gate passes
    Published --> Superseded: New version published
    Published --> Draft: Clone into a new draft
    Superseded --> Archived
```

### Publication requirements

Publishing requires:

- A validated roster.
- Zero open blocking conflicts.
- Current roster revision.
- Non-stale master data.
- Matching input and content hashes.
- Successful server-side publication checks.

Published entries are not edited in place. A new draft is created when a published schedule needs modification.

---

## 9. Conflict detection

The validator classifies coverage gaps using root-cause categories:

| Root cause | Meaning |
|---|---|
| `insufficient_eligible` | The assigned or eligible employee pool is smaller than the required staffing level |
| `schedule_caused_gap` | Eligible capacity existed but was not successfully allocated |
| `temporary_unavailability` | Leave, weekly offs, or approved unavailability reduced the available pool |
| `allocation_conflict` | Shift overlap, exclusivity, or daily assignment limits prevented allocation |

Conflicts are deduplicated using deterministic fingerprints. Revalidation updates existing conflicts and marks resolved conflicts accordingly.

### Example: single-resource employee becomes unavailable

Suppose one employee manages every process for a brand.

If that employee becomes unavailable on a required operating day:

1. The employee is excluded from the eligible pool.
2. The affected brand-process demands are recalculated.
3. The validator identifies insufficient coverage.
4. Blocking coverage conflicts are recorded.
5. The manager receives possible corrective actions, such as assigning a backup or changing the assignment configuration.
6. Publication remains blocked until the coverage gap is resolved.

The system does not fabricate coverage or silently ignore the employee's unavailability.

---

## 10. Technology stack

| Area | Technologies |
|---|---|
| Frontend framework | Next.js 16, React 19 |
| Language | TypeScript 5.7 |
| Styling and UI | Tailwind CSS 4, Base UI, Lucide React |
| Backend | Node.js 20+, Express 4 |
| Validation and contracts | Zod |
| Database | MongoDB Atlas |
| ODM | Mongoose 8 |
| Authentication | JWT, bcryptjs |
| Security middleware | Helmet, CORS, express-rate-limit |
| Logging | Pino |
| File imports | Multer, csv-parse, csv-stringify, ExcelJS, JSZip |
| Testing | Vitest, Supertest, mongodb-memory-server |
| Frontend data and forms | React Hook Form and the project's typed API client |
| Deployment targets | Vercel and Render |

The scheduling engine and shared contracts are maintained as internal TypeScript workspace packages.

---

## 11. Project structure

The following is the logical structure described by the project documentation. Keep this tree synchronized with the actual Git repository before publishing.

```text
Roster_Management/
├── README.md
├── .gitignore
│
├── backend/
│   ├── .env.example
│   ├── package.json
│   ├── tsconfig.base.json
│   ├── docs/
│   │   └── API.md
│   │
│   ├── apps/
│   │   └── api/
│   │       └── src/
│   │           ├── app.ts
│   │           ├── server.ts
│   │           ├── config/
│   │           ├── middleware/
│   │           ├── models/
│   │           ├── routes/
│   │           ├── services/
│   │           ├── imports/
│   │           ├── seeds/
│   │           └── tests/
│   │
│   └── packages/
│       ├── contracts/
│       │   └── src/
│       └── scheduling-engine/
│           └── src/
│
└── frontend/
    ├── .env.example
    ├── next.config.mjs
    ├── package.json
    ├── app/
    ├── components/
    ├── public/
    └── src/
        └── services/
            └── api/
```

---

## 12. Installation and local setup

### Prerequisites

- Node.js 20 or later.
- npm 10 or later.
- MongoDB Atlas cluster, or a local MongoDB replica set configured for transactions.
- Git.

### 12.1 Clone the repository

```bash
git clone <your-github-repository-url>
cd Roster_Management
```

### 12.2 Install backend dependencies

```bash
cd backend
npm install
```

The backend workspace contains the API, shared contracts, and scheduling engine packages.

### 12.3 Install frontend dependencies

Open a second terminal from the repository root:

```bash
cd frontend
npm install
```

### 12.4 Configure environment variables

Backend:

```bash
cd backend
cp .env.example .env
```

Set the MongoDB connection string and a strong JWT secret in `backend/.env`.

Frontend:

```bash
cd frontend
cp .env.example .env.local
```

Configure the frontend API base URL to point to the local backend.

### 12.5 Seed demo data

From the backend directory:

```bash
npm run seed
```

Run this only if the seed script is configured and you intend to populate the target database with demo data.

### 12.6 Start the backend

```bash
cd backend
npm run dev
```

Expected local API address, if using the documented default port:

```text
http://localhost:4000
```

### 12.7 Start the frontend

In another terminal:

```bash
cd frontend
npm run dev
```

Expected local frontend address:

```text
http://localhost:3000
```

### 12.8 Build and test

Backend:

```bash
cd backend
npm run typecheck
npm run build
npm test
```

Frontend:

```bash
cd frontend
npx tsc --noEmit
npm run build
```

> **Repository verification:** These commands reflect the supplied project README. Check the actual package scripts and workspace configuration before relying on them. If the repository has changed, update this section to match the current manifests.

---

## 13. Environment variables

Do not commit real credentials, database connection strings, JWT secrets, or production tokens.

### Backend — `backend/.env.example`

| Variable | Purpose | Example |
|---|---|---|
| `NODE_ENV` | Runtime environment | `development` |
| `PORT` | API port | `4000` |
| `MONGODB_URI` | MongoDB connection string | `mongodb+srv://<user>:<password>@<cluster>/<database>` |
| `JWT_SECRET` | JWT signing secret | `<strong-random-secret>` |
| `JWT_EXPIRY` | Access-token lifetime | `12h` |
| `CORS_ORIGIN` | Allowed frontend origins | `http://localhost:3000` |
| `COMPANY_TIMEZONE` | Scheduling timezone | `Asia/Kolkata` |
| `UPLOAD_MAX_SIZE` | Maximum upload size in bytes | `5242880` |
| `TEMP_UPLOAD_DIR` | Temporary upload directory | `./tmp/uploads` |
| `LOG_LEVEL` | Pino logging level | `info` |
| `SEED_MANAGER_EMAIL` | Optional seed manager email | `manager@example.local` |
| `SEED_MANAGER_PASSWORD` | Optional seed manager password | `<local-only-password>` |
| `SEED_POD_LEAD_PASSWORD` | Optional seed pod-lead password | `<local-only-password>` |
| `SEED_EMPLOYEE_PASSWORD` | Optional seed employee password | `<local-only-password>` |

### Frontend — `frontend/.env.example`

| Variable | Purpose | Example |
|---|---|---|
| `NEXT_PUBLIC_API_BASE_URL` | Backend API base URL | `http://localhost:4000/api/v1` |
| `VITE_API_BASE_URL` | Compatibility alias, if used by the API client | `http://localhost:4000/api/v1` |

Only retain environment variables that are actually read by the application. The `.env.example` files should match the backend and frontend environment schemas.

---

## 14. Testing

The supplied project documentation reports an automated test baseline of **34 passing tests**.

### Reported results

| Test area | Reported result |
|---|---:|
| Scheduling engine | 10/10 |
| Backend API | 24/24 |
| Total | **34/34** |

### Scheduling engine coverage

The reported engine tests cover:

- Deterministic generation.
- Calendar and operating-rule behaviour.
- Shift and overnight overlap checks.
- Weekly-off quotas.
- Exclusivity.
- Joint resource allocation.
- Validator edge cases.

### Backend API coverage

The reported backend suites include:

- Batch CSV/XLSX and ZIP imports.
- Unsafe archive rejection.
- Import mapping and validation.
- Transaction rollback and idempotent retries.
- Revision concurrency.
- Dry-run edit and conflict-action workflows.
- Multi-tenant authentication and isolation.
- Roster lifecycle and impact handling.
- Master-data and authorization checks.
- End-to-end REST workflow.

### Frontend checks

The supplied documentation reports:

- `npx tsc --noEmit` passing.
- `npm run build` passing.
- No dedicated automated frontend unit or browser-test suite configured.

**Important:** The numbers above are the results reported in the project notes, not a live test execution performed while preparing this README. Re-run the commands before submission and update the results and verification date.

---

## 15. Deployment

The documented deployment targets are MongoDB Atlas, Render, and Vercel.

### Database — MongoDB Atlas

1. Create a MongoDB Atlas cluster.
2. Create a dedicated database user.
3. Configure network access for the deployed backend.
4. Add the connection string to the backend environment variables.
5. Ensure the deployment configuration supports the transactions used by the application.

### Backend — Render

Documented configuration:

| Setting | Value |
|---|---|
| Service type | Web Service |
| Root directory | `backend` |
| Build command | `npm ci && npm run build` |
| Start command | `npm run start` |
| Health check | `/api/v1/health` |

Configure the required production environment variables in Render.

### Frontend — Vercel

Documented configuration:

| Setting | Value |
|---|---|
| Framework | Next.js |
| Root directory | `frontend` |
| Build command | `npm run build` |
| Output | `.next` |

Set `NEXT_PUBLIC_API_BASE_URL` to the deployed backend API URL.

### Deployment links

- **Application:** [Add verified live URL]
- **API health endpoint:** [Add verified endpoint URL]
- **Repository:** [Add GitHub URL]

Do not mark the application as deployed until the public application and API have been tested.

---

## 16. Assessment questions and engineering decisions

This section addresses the eight reasoning questions specified in the DataStraw internship assignment.

### Q1. How did you model employees, brands, processes, pods, and their relationships?

Employees, pods, brands, and processes are separate collections. An employee belongs to a pod through `podId`, and a pod can reference a pod lead who must be an active member of that pod.

Brands and processes are connected through the `brandProcesses` junction collection. This supports multiple processes per brand and reuse of a process across brands.

The `assignments` collection represents the effective-dated many-to-many relationship between employees and brand-process units. Each assignment stores its employee, brand-process, effective dates, role, priority, exclusivity, and optional shift window.

Roster entries are stored per employee per date and contain an `allocations[]` array. This supports employees covering multiple eligible brand-process responsibilities on the same day.

### Q2. How does your system generate a roster and determine whether it satisfies the required constraints?

The deterministic `generateRoster()` pipeline builds daily demand from resolved operating rules, determines employee eligibility, plans weekly offs, and performs joint date-wide allocation.

MRV ordering and forward checking guide the bounded weekly-off search. The allocator considers shared employees jointly so one employee is not counted as available independently for multiple conflicting responsibilities.

The resulting entries are then passed to `validateRoster()`. The validator recomputes eligibility, coverage, overlaps, exclusivity, daily caps, and weekly-off rules from the source inputs. Generation and validation are separate so a generated result is not automatically trusted.

### Q3. How did you handle the difference between single-resource brands and brands with multiple employees?

The system does not require separate hardcoded scheduling paths for these two patterns.

Both use the same brand-process demand model and employee assignment relationships. A single-resource brand naturally has little or no staffing slack, so its constrained requirements receive priority during planning.

A multi-employee process can use its available staffing capacity to distribute work and provide backup coverage when one employee is unavailable, provided the remaining eligible employees can satisfy the demand.

### Q4. What happens when an employee manages all processes for a brand but is unavailable on a required working day?

The employee is excluded from the eligible pool for the affected date when a hard availability block applies.

The validator then identifies the uncovered brand-process requirements and records blocking coverage conflicts. The manager can review possible actions, such as assigning a qualified backup, adding an assignment, changing an approved leave where operationally appropriate, or adjusting the operating requirement.

The application does not report coverage that does not actually exist. Publication remains blocked until the blocking conflicts are resolved.

### Q5. How does your system handle conflicting requirements or insufficient staffing?

The validator compares required staffing with eligible and actual coverage. Coverage gaps are deduplicated using deterministic fingerprints and classified by root cause:

- `insufficient_eligible`
- `schedule_caused_gap`
- `temporary_unavailability`
- `allocation_conflict`

Conflicts include their affected date, brand-process, staffing details, severity, and possible corrective actions. Revalidation updates existing conflicts and marks resolved conflicts accordingly.

Blocking conflicts prevent publication. Soft preference violations can be represented as warnings rather than treated as mandatory coverage failures.

### Q6. Which parts of the process did you automate, and which did you leave under human control? Why?

The system automates calendar resolution, demand calculation, eligibility checks, weekly-off planning, joint allocation, gap repair, independent validation, conflict classification, and impact analysis.

Human managers retain control over leave and availability decisions, master-data changes, assignment changes, acceptance of suggested corrective actions, manual overrides, import commit choices, and final roster publication.

This separation automates repetitive constraint checking while preserving human accountability for operational decisions.

### Q7. If the company doubled its team and brand count, what would you change about your solution?

I would first profile generation and database queries using realistic larger datasets. I would preserve compound indexes and add cursor-based pagination where directory and reporting data grow.

For heavier generation and large imports, I would introduce an asynchronous job queue and worker process so long-running work does not occupy ordinary HTTP requests.

I would also partition date-level allocation across disconnected employee-brand components where possible, and add performance telemetry for search-node expansion, allocation, and database queries.

### Q8. If you had one additional week to work on this, what would you improve first?

I would prioritize stronger scheduling optimization and verification.

First, I would evaluate a min-cost max-flow or constraint-programming approach for improving fairness and preference satisfaction while preserving hard constraints and deterministic behaviour.

Second, I would expand edge-case and property-based tests around overnight shifts, adjacent-month boundaries, concurrent edits, and larger datasets.

Third, I would add Playwright end-to-end tests for the complete import, generation, conflict resolution, validation, publication, and clone workflow.

---

## 17. Security and data integrity

The application documents the following safeguards:

- Password hashing with `bcryptjs`.
- JWT authentication and server-side token invalidation.
- Server-side role-based authorization.
- Organization-scoped data access.
- Request validation using shared Zod schemas.
- Mongoose schema validation and database indexes.
- Rate limiting for authentication endpoints.
- Helmet security middleware.
- Environment-based secret management.
- Optimistic concurrency for roster edits.
- Transaction-backed critical writes and publication.
- Append-only audit events.
- Safe CSV/XLSX/ZIP import validation.

Security controls must be enforced on the backend. Hiding a UI action is not a substitute for authorization.

---

## 18. Limitations and future improvements

The following are potential next steps, rather than claims of already implemented functionality.

1. **Scheduling optimization:** Explore min-cost max-flow or constraint programming to improve fairness and preference satisfaction.
2. **Background processing:** Introduce asynchronous workers and progress updates for large imports and multi-month generation.
3. **API documentation:** Generate an OpenAPI 3.1 specification from shared Zod contracts.
4. **Browser automation:** Add Playwright end-to-end tests for critical manager workflows.
5. **Performance testing:** Benchmark larger employee, brand, process, and assignment datasets.
6. **Operational notifications:** Add notifications for roster changes and approval events.
7. **Advanced reporting:** Expand workforce fairness, workload distribution, and historical coverage analysis.

The primary priority remains reliable scheduling, accurate coverage, and explainable conflicts.

---

## 19. Documentation

Additional project documentation should be maintained alongside this README.

| Document | Purpose |
|---|---|
| `docs/architecture.md` | System architecture, components, and design decisions |
| `docs/API.md` | API endpoints, request schemas, responses, and error codes |
| `docs/assumptions.md` | Configurable assumptions and business-rule decisions |
| Phase 1 Project Blueprint | Requirements, functional scope, acceptance criteria, and test catalogue |
| Phase 2 Architecture Specification | Detailed architecture, scheduling design, persistence, and implementation guidance |

---

## 20. License

No `LICENSE` file was present in the supplied repository documentation.

Unless a license is added, all rights remain with the repository author. Add an explicit license file if you intend to grant others permission to use, modify, or distribute this project.

---

**Built as part of the DataStraw Smart Roster Management System internship assessment.**
