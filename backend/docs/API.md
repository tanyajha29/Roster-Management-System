# DataStraw REST API v1 Documentation

Base URL: `/api/v1`

## Response Envelopes

### Success Response
```json
{
  "data": {},
  "meta": {
    "pagination": {
      "page": 1,
      "limit": 25,
      "total": 32,
      "totalPages": 2
    }
  }
}
```

### Error Response
```json
{
  "error": {
    "code": "REVISION_MISMATCH",
    "message": "Roster revision mismatch",
    "details": [
      { "field": "expectedRevision", "message": "Expected 1, current 2" }
    ],
    "requestId": "c1f3e2a4-..."
  }
}
```

### Standard Error Codes
- `VALIDATION_ERROR` (400)
- `INVALID_ID` (400)
- `UNAUTHENTICATED` (401)
- `FORBIDDEN` (403)
- `NOT_FOUND` (404)
- `DUPLICATE` (409)
- `REVISION_MISMATCH` (409)
- `ACTIVE_DRAFT_EXISTS` (409)
- `STALE_VALIDATION` (409)
- `ROSTER_PUBLISHED` (409)
- `BUSINESS_RULE` (422)
- `BLOCKING_CONFLICTS` (422)
- `IMPORT_VALIDATION_FAILED` (422)
- `IMPORT_COMMIT_FAILED` (422)
- `INTERNAL` (500)

---

## Endpoint Groups

### Auth (`/api/v1/auth`)
- `POST /auth/login` — Body: `{ "email": "manager@datastraw.local", "password": "..." }` -> `{ token, expiresIn, user }`
- `POST /auth/logout` — Invalidates current JWT immediately by incrementing `tokenVersion`.
- `GET /auth/me` — Returns current authenticated user profile.

### Settings (`/api/v1/settings`)
- `GET /settings`
- `PATCH /settings` — Manager only. Supports `timezone`, `weekStartsOn`, `offsPerWeek`, `quotaCountsHoliday`, `maxConsecutiveWorkDays`, `maxAssignmentsPerEmployeePerDay`, `searchBudgetNodes`, `defaultMinStaff`, `expectedRevision`.

### Master Data
- **Pods** (`/api/v1/pods`): `POST /`, `GET /`, `GET /:id`, `PATCH /:id`, `POST /:id/deactivate`, `POST /:id/assign-employees`, `POST /:id/assign-lead`
- **Employees** (`/api/v1/employees`): `POST /`, `GET /?podId=&status=&search=&page=&limit=`, `GET /:id`, `PATCH /:id`, `POST /:id/deactivate`, `GET /:id/assignments`, `GET /:id/availability`, `GET /:id/leaves`, `GET /:id/roster-history`
- **Brands** (`/api/v1/brands`): `POST /`, `GET /`, `GET /:id`, `PATCH /:id`, `POST /:id/deactivate`, `GET /:id/processes`, `GET /:id/assignments`, `GET /:id/coverage`
- **Processes** (`/api/v1/processes`): `POST /`, `GET /`, `GET /:id`, `PATCH /:id`, `POST /:id/deactivate`
- **Brand-Processes** (`/api/v1/brand-processes`): `POST /`, `GET /`, `GET /:id`, `PATCH /:id`, `POST /:id/deactivate`
- **Assignments** (`/api/v1/assignments`): `POST /`, `GET /?employeeId=&brandId=&processId=&brandProcessId=&podId=&role=&status=`, `GET /:id`, `PATCH /:id`, `POST /:id/deactivate`

### Rules, Availability, Leaves & Holidays
- **Working Rules** (`/api/v1/working-rules`): `POST /`, `GET /`, `GET /:id`, `PATCH /:id`, `POST /:id/deactivate`
- **Availability** (`/api/v1/availability`): `POST /`, `GET /`, `GET /:id`, `PATCH /:id`, `POST /:id/approve`, `POST /:id/reject`
- **Leaves** (`/api/v1/leaves`): `POST /`, `GET /`, `GET /:id`, `PATCH /:id`, `POST /:id/approve`, `POST /:id/reject`
- **Holidays** (`/api/v1/holidays`): `POST /`, `GET /`, `GET /:id`, `PATCH /:id`, `POST /:id/deactivate`

### Rosters (`/api/v1/rosters`)
- `POST /rosters/generate` — Body: `{ "month": "2026-12", "replaceDraft": false }`
- `GET /rosters?month=&status=`
- `GET /rosters/:id`
- `GET /rosters/:id/versions`
- `GET /rosters/:id/diff?otherRosterId=`
- `GET /rosters/:id/entries`
- `GET /rosters/:id/coverage` — Returns `requiredMinStaff`, `assignedPool`, `eligiblePool`, `assignableCapacity`, `actualCoverage`, `gap`, `status`
- **Five Views**:
  - `GET /rosters/:id/views/company`
  - `GET /rosters/:id/views/pod`
  - `GET /rosters/:id/views/brand`
  - `GET /rosters/:id/views/process`
  - `GET /rosters/:id/views/employee`
- `POST /rosters/:id/validate`
- `POST /rosters/:id/revalidate`
- `POST /rosters/:id/edits` — Body: `{ "expectedRevision": 1, "dryRun": false, "edits": [...] }`
- `POST /rosters/:id/edits/dry-run`
- `POST /rosters/:id/repair` — Body: `{ "expectedRevision": 1, "dryRun": false }`
- `POST /rosters/:id/rebuild-scope` — Body: `{ "expectedRevision": 1, "employeeIds": [...], "dates": [...] }`
- `POST /rosters/:id/clone` — Body: `{ "replaceDraft": false }`
- `POST /rosters/:id/publish` — Body: `{ "expectedRevision": 2 }`
- `POST /rosters/:id/archive` — Body: `{ "expectedRevision": 2 }`
- `DELETE /rosters/:id` — Draft only, Body: `{ "expectedRevision": 1 }`
- `POST /rosters/:id/impact` — Body: `{ "employeeIds": [...], "dates": [...] }`

### Conflicts & Action Preview (`/api/v1/conflicts`)
- `GET /conflicts?rosterId=&date=&brandId=&severity=&rootCause=&status=`
- `GET /conflicts/:id`
- `POST /conflicts/:id/resolve` — Body: `{ "status": "resolved" | "acknowledged", "resolutionNote": "..." }`
- `POST /conflicts/rosters/:rosterId/actions/preview` — Body: `{ "expectedRevision": 1, "actionType": "RECALL_FROM_OFF", "params": {...} }`
- `POST /conflicts/rosters/:rosterId/actions/apply` — Body: `{ "expectedRevision": 1, "actionType": "RECALL_FROM_OFF", "params": {...}, "confirmed": true }`

### Bulk CSV/XLSX Imports (`/api/v1/imports`)
- `GET /imports/templates` — Lists all 10 data types in recommended dependency order.
- `GET /imports/templates/:dataType?format=csv|xlsx` — Downloads schema-accurate CSV or styled XLSX template.
- `POST /imports/upload` — Multipart form-data (`file`, `dataType`, optional `sheetName`).
- `POST /imports/:id/map-columns` — Body: `{ "columnMapping": { "employeeCode": "emp_code", ... } }`
- `POST /imports/:id/validate` — Body: `{ "importMode": "create_only" | "upsert_by_natural_key" }`
- `GET /imports/:id/preview?page=1&limit=25&filter=all|valid|invalid|duplicate|updates`
- `GET /imports/:id/report` — Downloads CSV validation error report with formula-injection protection.
- `POST /imports/:id/commit` — Body: `{ "importMode": "create_only", "importValidOnly": false, "confirmed": true, "idempotencyKey": "..." }`
- `POST /imports/:id/cancel`
- `GET /imports` & `GET /imports/:id`

### Audit & Health
- `GET /api/v1/audit`
- `GET /api/v1/health`
