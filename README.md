# RMS --Roster Management System

> A constraint-aware workforce scheduling platform for managing monthly rosters, operational coverage, employee availability, and scheduling conflicts across multiple brands, processes, and pods.

![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue)
![Next.js](https://img.shields.io/badge/Next.js-16-black)
![Node.js](https://img.shields.io/badge/Node.js-20%2B-green)
![MongoDB](https://img.shields.io/badge/Database-MongoDB%20Atlas-brightgreen)
![Tests](https://img.shields.io/badge/Tests-34%20reported%20passing-success)
---

## Table of Contents

1. [Overview](#1-overview)
2. [Screenshots and Demo](#2-screenshots-and-demo)
3. [Key Features](#3-key-features)
4. [Architecture](#4-architecture)
5. [Scheduling Engine](#5-scheduling-engine)
6. [Data Model](#6-data-model)
7. [Roster Lifecycle and Conflict Detection](#7-roster-lifecycle-and-conflict-detection)
8. [Technology Stack](#8-technology-stack)
9. [Installation and Setup](#9-installation-and-setup)
10. [Testing](#10-testing)
11. [Assessment Questions and Engineering Decisions](#11-assessment-questions-and-engineering-decisions)
12. [Project Structure](#12-project-structure)
13. [Environment Variables](#13-environment-variables)

---

## 1. Overview

DataStraw is a full-stack workforce scheduling application designed for customer experience and operations teams managing multiple D2C brands.

It replaces spreadsheet-driven roster planning with a centralized platform that manages employees, operational pods, brands, processes, assignments, working calendars, availability, and leave records.

The central challenge is not displaying a calendar. It is generating a roster that satisfies client-specific operating requirements while respecting employee availability and avoiding resource conflicts.

DataStraw uses a deterministic TypeScript scheduling engine to:

- Generate company-wide monthly rosters.
- Allocate employees across brand-process requirements.
- Respect availability, weekly offs, approved leaves, and operating calendars.
- Detect staffing shortages and scheduling conflicts.
- Independently validate generated rosters.
- Explain unresolved coverage gaps.
- Support manual corrections and controlled roster publication.

### Core design principles

- **Correctness first:** Mandatory coverage and hard constraints take priority.
- **Deterministic scheduling:** Identical inputs and options produce reproducible results.
- **Independent validation:** Generated schedules are independently checked.
- **Configurable operations:** Brands, processes, employees, and working rules are configurable.
- **Human accountability:** Managers control approvals, overrides, conflict resolution, and publication.
- **Traceability:** Roster versions and audit events preserve operational history.

---

## 2. Screenshots and Demo

The following screenshots demonstrate the major workflows and capabilities of DataStraw.

Screenshots are maintained in the `docs/screenshots/` directory.

### Application Screenshots

| # | Module | Screenshot | Description |
|---|---|---|---|
| 1 | Dashboard | ![Dashboard](docs/screenshots/dashboard.png) | Workforce overview, roster statistics, and operational coverage. |
| 2 | Workforce Management | ![Workforce](docs/screenshots/workforce.png) | Employee directory, pod management, and workforce details. |
| 3 | Brand and Process Management | ![Brands](docs/screenshots/brands.png) | Brand configuration, process mappings, and staffing requirements. |
| 4 | Roster Calendar | ![Roster](docs/screenshots/roster-calendar.png) | Monthly employee schedules, assignments, and weekly offs. |
| 5 | Conflict Centre | ![Conflicts](docs/screenshots/conflict-centre.png) | Coverage shortages, scheduling conflicts, and suggested corrective actions. |
| 6 | Bulk Import | ![Import](docs/screenshots/bulk-import.png) | Multi-file CSV/XLSX and ZIP-based workspace imports. |
| 7 | Reports | ![Reports](docs/screenshots/reports.png) | Workforce distribution, roster summaries, and coverage reporting. |
| 8 | Roster Management | ![Roster Lifecycle](docs/screenshots/roster-lifecycle.png) | Draft, validation, publication, and roster version management. |

> Replace the example image paths with your actual screenshot filenames. Remove any rows for screens that are not implemented.

### Demo Video

[Watch the DataStraw Application Walkthrough](ADD_DEMO_VIDEO_URL)

The walkthrough should demonstrate the complete workflow:

1. Configure the workforce and operational requirements.
2. Import multiple workspace datasets.
3. Generate a monthly roster.
4. Identify coverage gaps and scheduling conflicts.
5. Resolve conflicts and revalidate the roster.
6. Publish the validated roster.

---

## 3. Key Features

### 3.1 Workforce and Pod Management

- Employee directory with search, pagination, and filters.
- Employee identifiers, skills, employment dates, and scheduling attributes.
- Active and inactive employee management.
- Pod creation and management.
- Pod lead membership validation.
- Soft deactivation to preserve historical references.

### 3.2 Brand and Process Management

- Independent management of brands and processes.
- Many-to-many brand-process relationships.
- Process-level staffing requirements and priorities.
- Different operating requirements for individual brand-process combinations.

### 3.3 Resource Assignments

Assignments connect employees to brand-process requirements using effective date ranges.

Each assignment supports:

- Primary or backup roles.
- Allocation priority.
- Exclusive assignment configuration.
- Optional shift start and end times.
- Effective-from and effective-to dates.

Employees can be assigned across multiple brands and processes, subject to scheduling constraints.

### 3.4 Working Rules and Availability

Supported operating patterns:

| Rule | Description |
|---|---|
| `ALL_365` | Operations on all days, including Sundays and holidays. |
| `HOLIDAY_OFF` | Operations except public holidays. |
| `SUNDAY_HOLIDAY_OFF` | Sundays and public holidays are closed. |
| `CUSTOM` | Configurable operating weekdays and holiday treatment. |

Employee availability includes:

- Fixed and preferred weekly offs.
- Approved unavailable dates.
- Planned and approved leaves.
- Approved comp-offs.
- Optional maximum consecutive working days.

Only approved leave and approved unavailability block scheduling. Pending requests remain visible without being treated as approved absences.

### 3.5 Monthly Roster Generation

- Company-wide monthly roster generation.
- Deterministic scheduling.
- Configurable weekly-off quotas.
- Cross-brand and cross-process allocation.
- Bounded search with diagnostics.
- Soft-off recall repair when required for coverage.
- Independent post-generation validation.

### 3.6 Coverage Validation

The system tracks separate coverage metrics for each brand-process-date:

| Metric | Meaning |
|---|---|
| `assignedPool` | Employees assigned to the operational requirement. |
| `eligiblePool` | Employees who pass eligibility checks. |
| `assignableCapacity` | Capacity remaining after joint allocation constraints. |
| `actualCoverage` | Distinct employees actually allocated. |

This distinction helps identify why a process is under-covered instead of reporting only a generic shortage.

### 3.7 Conflict Centre

Conflicts are deduplicated using deterministic fingerprints and include:

- Affected date and brand-process.
- Required and actual staffing.
- Severity and blocking status.
- Root cause.
- Relevant employee or allocation details.
- Suggested corrective actions.

Possible corrective actions include adding backup assignments, changing assignments, reviewing leave, adjusting staffing requirements, or closing an operational day where appropriate.

Suggestions can be previewed before application.

### 3.8 Manual Editing and Impact Analysis

- Manual changes to draft and validated rosters.
- Impact previews before applying changes.
- Optimistic concurrency protection.
- Revalidation across affected brand-processes.
- Immutable published rosters.
- Published roster cloning for subsequent revisions.

### 3.9 Bulk Workspace Import

Supports CSV, XLSX, and ZIP-based multi-file imports for:

`pods`, `employees`, `brands`, `processes`, `brand_processes`, `assignments`, `working_rules`, `availability`, `leaves`, and `holidays`.

Import capabilities include:

- Header detection and column aliases.
- Required-field mapping.
- Row-level validation.
- Natural-key checks.
- Idempotency protection.
- Transaction-backed commit workflows.
- ZIP archive safety checks.
- Spreadsheet formula-safe error reports.

### 3.10 Views, Reporting and Authentication

**Roster perspectives:**

- Company-wide.
- Pod-wise.
- Brand-wise.
- Process-wise.
- Employee-wise.

**Calendar views:** Weekly, Monthly, and Yearly.

**Authentication and authorization:**

- Organization onboarding.
- User registration and employee invitations.
- JWT authentication.
- Password hashing with `bcryptjs`.
- Token invalidation through token versioning.
- Role-based access control.
- Organization-level tenant isolation.

Supported roles include `owner`, `admin`, `manager`, `pod_lead`, `employee`, and `individual`.

---

## 4. Architecture

DataStraw follows a modular monolith architecture organized as an npm-workspaces monorepo.

It has two independently deployable applications:

- **Frontend:** Next.js application.
- **Backend:** Express REST API that invokes the scheduling engine in-process.

Shared TypeScript contracts maintain consistency between frontend requests and backend responses.

### High-Level Architecture

```mermaid
flowchart TD
    UI[Next.js Frontend]
    API[Express REST API]
    AUTH[Authentication and RBAC]
    SVC[Domain and Transaction Services]
    SNAP[Snapshot Builder]
    ENG[TypeScript Scheduling Engine]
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

### Layer Responsibilities

| Layer | Responsibility |
|---|---|
| Frontend | Screens, filters, roster calendar, conflict presentation, and user interactions. |
| Routes and Controllers | HTTP routing, request parsing, validation, and responses. |
| Services | Business logic, transactions, orchestration, audit, and impact handling. |
| Repositories | Mongoose queries, indexes, and persistence. |
| Snapshot Builder | Converts database records into scheduling engine inputs. |
| Scheduling Engine | Demand calculation, eligibility, allocation, generation, validation, and conflict detection. |
| MongoDB | Persistent storage and transaction-backed data integrity. |

The frontend displays server-confirmed coverage and conflict information. Scheduling decisions are made and validated by the backend.

---

## 5. Scheduling Engine

The scheduling engine is implemented as a standalone deterministic TypeScript package:

`@datastraw/scheduling-engine`

It accepts plain input data and returns plain results. It has no direct dependency on Express, Mongoose, database access, or framework-specific services.

### 5.1 Generation Pipeline

```mermaid
flowchart TD
    A[Load Monthly Scheduling Inputs]
    B[Resolve Operating Rules]
    C[Build Daily Staffing Demands]
    D[Determine Employee Eligibility]
    E[Plan Weekly Offs]
    F[Joint Date-Wide Allocation]
    G[Attempt Safe Gap Repair]
    H[Independent Validation]
    I{Blocking Conflicts?}
    J[Save Draft with Conflicts]
    K[Save Validated Roster]
    L[Manager Review and Correction]
    M[Manager Publication]

    A --> B --> C --> D --> E --> F --> G --> H --> I
    I -->|Yes| J --> L --> H
    I -->|No| K --> M
```

### 5.2 Demand Calculation

The engine resolves the applicable operating rule for each brand-process and date.

Rule precedence:

1. Brand-process rule.
2. Brand rule.
3. Company rule.

Within the same scope, the latest applicable `effectiveFrom` takes precedence, with priority used as a tie-breaker.

The resolved rule determines whether the process is operational and how many employees are required.

### 5.3 Employee Eligibility

Employees must satisfy hard eligibility conditions:

- Active employment status.
- Valid employment date range.
- Effective active assignment.
- No approved blocking leave or comp-off.
- No approved unavailable date.
- No fixed weekly-off conflict.
- No incompatible shift, exclusivity, or daily-cap constraint.

Preferred weekly offs and other soft preferences are considered without silently overriding mandatory requirements.

### 5.4 Allocation Strategy

The generation process uses:

- **Minimum Remaining Values (MRV):** Prioritizes the most constrained scheduling decisions.
- **Forward Checking:** Detects future allocation problems early.
- **Bounded Search:** Limits search using a configurable node budget.
- **Joint Date-Wide Allocation:** Prevents shared employees from being double-counted across conflicting responsibilities.
- **Safe Repair:** Recalls eligible soft weekly offs when required to resolve coverage gaps.

Search diagnostics record explored nodes and whether the configured search budget was exhausted.

### 5.5 Independent Validation

`validateRoster()` independently evaluates generated entries against the original scheduling inputs.

It checks:

- Staffing coverage.
- Employee eligibility.
- Duplicate allocations.
- Shift and overnight overlaps.
- Exclusivity.
- Daily assignment limits.
- Weekly-off rules.
- Configured consecutive-work-day constraints.

A roster is not considered publishable simply because generation completed. It must pass validation and satisfy the publication requirements.

### Hard Constraints vs Soft Preferences

| Hard Constraints | Soft Preferences / Warnings |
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

## 6. Data Model

The data model separates operational entities and uses references to represent their relationships.

### Core Relationships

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

### Collection Groups

| Domain | Collections |
|---|---|
| Organization and workforce | `organizations`, `users`, `invitations`, `pods`, `employees`, `settings` |
| Brands and assignments | `brands`, `processes`, `brandProcesses`, `assignments` |
| Calendar and availability | `workingRules`, `availability`, `leaves`, `holidays` |
| Roster governance | `rosters`, `rosterEntries`, `conflicts`, `auditEvents` |
| Imports | `importJobs`, `importBatches` |

The documented collection inventory contains 20 collections. Confirm the final count against actual Mongoose model registrations.

### Important Modelling Decisions

- Employees, brands, processes, and pods are independent entities.
- `brandProcesses` models the many-to-many relationship between brands and processes.
- `assignments` models effective-dated employee-to-brand-process relationships.
- A roster entry represents one employee on one date.
- A roster entry can contain multiple allocations.
- Coverage is derived from validated allocations rather than maintained as an independent counter.
- Business dates use `YYYY-MM-DD` strings to avoid timezone-induced date shifts.

---

## 7. Roster Lifecycle and Conflict Detection

### 7.1 Roster Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Validated: Validation passes
    Draft --> Draft: Conflicts remain
    Validated --> Draft: Manual edit or validation failure
    Validated --> Published: Publication checks pass
    Published --> Superseded: New version published
    Published --> Draft: Clone into new draft
    Superseded --> Archived
```

Publishing requires:

- A validated roster.
- Zero open blocking conflicts.
- Current roster revision.
- Non-stale master data.
- Matching input and content hashes.
- Successful server-side publication checks.

Published entries are not edited in place. Managers create a new draft to modify an existing published schedule.

### 7.2 Conflict Detection

The validator classifies coverage gaps using root-cause categories:

| Root Cause | Meaning |
|---|---|
| `insufficient_eligible` | Assigned or eligible employee pool is smaller than required staffing. |
| `schedule_caused_gap` | Eligible capacity existed but was not successfully allocated. |
| `temporary_unavailability` | Leave, weekly offs, or approved unavailability reduced capacity. |
| `allocation_conflict` | Shift overlap, exclusivity, or daily assignment limits prevented allocation. |

Conflicts are deduplicated using deterministic fingerprints. Revalidation updates existing conflicts and marks resolved conflicts accordingly.

### Example: Single-Resource Employee Becomes Unavailable

Suppose one employee manages every process for a brand.

When that employee becomes unavailable on an operational day:

1. The employee is excluded from the eligible pool.
2. Affected brand-process requirements are recalculated.
3. The validator identifies uncovered requirements.
4. Blocking conflicts are recorded.
5. The manager receives possible corrective actions.
6. Publication remains blocked until the conflicts are resolved.

The system does not fabricate coverage or silently ignore employee unavailability.

---

## 8. Technology Stack

| Area | Technologies |
|---|---|
| Frontend | Next.js 16, React 19, TypeScript 5.7 |
| Styling and UI | Tailwind CSS 4, Base UI, Lucide React |
| Backend | Node.js 20+, Express 4 |
| Validation | Zod |
| Database | MongoDB Atlas |
| ODM | Mongoose 8 |
| Authentication | JWT, bcryptjs |
| Security | Helmet, CORS, express-rate-limit |
| Logging | Pino |
| File imports | Multer, csv-parse, csv-stringify, ExcelJS, JSZip |
| Testing | Vitest, Supertest, mongodb-memory-server |
| Forms and frontend data | React Hook Form and typed API client |
| Deployment | Vercel and EthioDeploy |

The scheduling engine and shared contracts are maintained as internal TypeScript workspace packages.

---

## 9. Installation and Setup

### Prerequisites

- Node.js 20 or later.
- npm 10 or later.
- MongoDB Atlas cluster or a local MongoDB replica set configured for transactions.
- Git.

### 9.1 Clone the Repository

```bash
git clone <your-github-repository-url>
cd Roster_Management
```

### 9.2 Install Dependencies

Backend:

```bash
cd backend
npm install
```

Frontend, in a separate terminal:

```bash
cd frontend
npm install
```

### 9.3 Configure Environment Variables

Backend:

```bash
cd backend
cp .env.example .env
```

Frontend:

```bash
cd frontend
cp .env.example .env.local
```

Configure the MongoDB connection string, JWT secret, and frontend API base URL.

### 9.4 Seed Demo Data

From the backend directory:

```bash
npm run seed
```

Run this only if the seed script is configured and you intend to populate the target database.

### 9.5 Start the Backend

```bash
cd backend
npm run dev
```

Expected API address:

`http://localhost:4000`

### 9.6 Start the Frontend

```bash
cd frontend
npm run dev
```

Expected frontend address:

`http://localhost:3000`

### 9.7 Build and Test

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

> Verify the actual package scripts and workspace configuration before submission. These commands should match the repository's current manifests.

---

## 10. Testing

The supplied project documentation reports an automated test baseline of **34 passing tests**.

### Reported Test Results

| Test Area | Reported Result |
|---|---:|
| Scheduling Engine | 10/10 |
| Backend API | 24/24 |
| **Total** | **34/34** |

### Scheduling Engine Tests

The reported tests cover:

- Deterministic generation.
- Calendar and operating-rule behaviour.
- Shift and overnight overlap checks.
- Weekly-off quotas.
- Exclusivity.
- Joint resource allocation.
- Validator edge cases.

### Backend API Tests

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

### Frontend Checks

The supplied documentation reports:

- `npx tsc --noEmit` passing.
- `npm run build` passing.
- No dedicated automated frontend unit or browser-test suite configured.

> **Verification note:** The numbers above are the results reported in the project notes, not a live test execution during README preparation. Re-run the commands before submission and update the results and verification date.

---

## 11. Assessment Questions and Engineering Decisions

### Q1. How did you model employees, brands, processes, pods, and their relationships?

Employees, pods, brands, and processes are separate collections. Employees belong to pods through `podId`, and pods can reference a pod lead who must be an active member.

Brands and processes are connected through the `brandProcesses` junction collection. This supports multiple processes per brand and reuse of processes across brands.

The `assignments` collection represents the effective-dated many-to-many relationship between employees and brand-process units. Each assignment stores its employee, brand-process, effective dates, role, priority, exclusivity, and optional shift window.

Roster entries are stored per employee per date and contain an `allocations[]` array, allowing an employee to cover multiple eligible responsibilities on the same day.

### Q2. How does your system generate a roster and determine whether it satisfies the required constraints?

The deterministic `generateRoster()` pipeline builds daily demand from resolved operating rules, determines employee eligibility, plans weekly offs, and performs joint date-wide allocation.

MRV ordering and forward checking guide the bounded weekly-off search. The allocator considers shared employees jointly so one employee is not counted independently for multiple conflicting responsibilities.

The resulting entries are passed to `validateRoster()`, which independently checks eligibility, coverage, overlaps, exclusivity, daily caps, and weekly-off rules.

Generation and validation are separate so that a generated result is not automatically trusted.

### Q3. How did you handle the difference between single-resource brands and brands with multiple employees?

The system does not require separate hardcoded scheduling paths.

Both use the same brand-process demand model and employee assignment relationships.

A single-resource brand naturally has little or no staffing slack, so its constrained requirements receive priority during planning.

A multi-employee process can distribute responsibilities and provide backup coverage when one employee is unavailable, provided the remaining eligible employees can satisfy the demand.

### Q4. What happens when an employee manages all processes for a brand but is unavailable on a required working day?

The employee is excluded from the eligible pool for the affected date when a hard availability block applies.

The validator identifies uncovered brand-process requirements and records blocking coverage conflicts.

Managers can review corrective actions, such as assigning a qualified backup, adding an assignment, changing approved leave where operationally appropriate, or adjusting the operating requirement.

The application does not report coverage that does not exist. Publication remains blocked until the blocking conflicts are resolved.

### Q5. How does your system handle conflicting requirements or insufficient staffing?

The validator compares required staffing with eligible and actual coverage.

Coverage gaps are deduplicated using deterministic fingerprints and classified by root cause:

- `insufficient_eligible`
- `schedule_caused_gap`
- `temporary_unavailability`
- `allocation_conflict`

Conflicts include their affected date, brand-process, staffing details, severity, and possible corrective actions.

Revalidation updates existing conflicts and marks resolved conflicts accordingly. Blocking conflicts prevent publication, while soft preference violations can be represented as warnings.

### Q6. Which parts of the process did you automate, and which did you leave under human control? Why?

The system automates calendar resolution, demand calculation, eligibility checks, weekly-off planning, joint allocation, gap repair, independent validation, conflict classification, and impact analysis.

Managers retain control over leave and availability decisions, master-data changes, assignment changes, acceptance of suggested corrective actions, manual overrides, import commit choices, and final roster publication.

This approach automates repetitive constraint checking while preserving human accountability for operational decisions.

### Q7. If the company doubled its team and brand count, what would you change about your solution?

I would first profile generation and database queries using realistic larger datasets.

For heavier generation and large imports, I would introduce an asynchronous job queue and worker processes so long-running work does not occupy ordinary HTTP requests.

I would also partition date-level allocation across disconnected employee-brand components where possible and add performance telemetry for search-node expansion, allocation, and database queries.

### Q8. If you had one additional week to work on this, what would you improve first?

I would prioritize stronger scheduling optimization and verification.

First, I would evaluate a min-cost max-flow or constraint-programming approach for improving fairness and preference satisfaction while preserving hard constraints and deterministic behaviour.

Second, I would expand edge-case and property-based tests around overnight shifts, adjacent-month boundaries, concurrent edits, and larger datasets.

Third, I would add Playwright end-to-end tests for the complete import, generation, conflict resolution, validation, publication, and clone workflow.

---
## 12. Project Structure

DataStraw follows an npm-workspaces monorepo structure.

```text
Roster_Management/
├── README.md
├── docs/
│   ├── screenshots/
│   ├── architecture.md
│   ├── API.md
│   └── assumptions.md
│
├── backend/
│   ├── apps/
│   │   └── api/
│   │       └── src/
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
│       └── scheduling-engine/
│
└── frontend/
    ├── app/
    ├── components/
    ├── public/
    └── src/
        └── services/
            └── api/
```

---

## 13. Environment Variables

Configure environment variables in the respective `.env` and `.env.local` files.

### Backend

| Variable | Purpose |
|---|---|
| `NODE_ENV` | Runtime environment |
| `PORT` | Backend API port |
| `MONGODB_URI` | MongoDB connection string |
| `JWT_SECRET` | JWT signing secret |
| `JWT_EXPIRY` | Access-token lifetime |
| `CORS_ORIGIN` | Allowed frontend origins |
| `COMPANY_TIMEZONE` | Scheduling timezone |
| `UPLOAD_MAX_SIZE` | Maximum upload size |
| `TEMP_UPLOAD_DIR` | Temporary upload directory |
| `LOG_LEVEL` | Logging level |

### Frontend

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_API_BASE_URL` | Backend API base URL |
| `VITE_API_BASE_URL` | Compatibility alias, if used by the API client |

Refer to `backend/.env.example` and `frontend/.env.example` for the actual configuration values.

**Never commit real credentials, database connection strings, JWT secrets, or production tokens.**

---

**Built as part of the DataStraw Smart Roster Management System internship assessment.**