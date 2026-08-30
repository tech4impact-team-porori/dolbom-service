# Admin Operations Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the admin contract's request oversight, recipient management, helper management, and activity-log review endpoints.

**Architecture:** Register all admin routes beneath `/admin` with a shared `ADMIN` pre-handler. Keep request oversight read-only, use named service actions for mutations, and execute assignment, archive, status, and review changes transactionally through focused repositories.

**Tech Stack:** Node.js 22+, TypeScript 6, Fastify 5, Zod 4, Prisma 7, PostgreSQL, Vitest, pnpm workspaces.

## Global Constraints

- `api-contracts/dolbom-manager-admin-mvp-v1.md` is authoritative for payloads and results.
- All `/admin/*` routes require authenticated `ADMIN`; `REQUESTER` and `HELPER` receive `403 FORBIDDEN`.
- Admins may create a new `REQUESTED` request on behalf of a recipient but never mutate an existing request's lifecycle status.
- Recipient removal means archive, never physical deletion; archived records retain all history.
- Manually registered recipients and helpers do not receive fabricated passwords or credentials.
- Only one active helper assignment may exist per recipient; only `ACTIVE` helpers are eligible.
- Activity logs may transition only from `PENDING_REVIEW` to `APPROVED` or `REJECTED`; rejection reason is required.
- List endpoints use opaque cursor pagination with limit 1–50 and contract-defined filters.

---

## File Structure

- `apps/api/src/modules/admin/admin-routes.ts`: module registration and shared admin pre-handlers.
- `apps/api/src/modules/admin/recipients/admin-recipient-{repository,service,routes}.ts`: admin recipient CRUD, archive, restore, and assignments.
- `apps/api/src/modules/admin/helpers/admin-helper-{repository,service,routes}.ts`: helper profile CRUD, lifecycle, and statistics.
- `apps/api/src/modules/admin/requests/admin-request-{repository,service,routes}.ts`: read-only oversight and on-behalf request creation.
- `apps/api/src/modules/admin/activity-logs/admin-activity-log-{repository,service,routes}.ts`: review reads and state transitions.
- `apps/api/tests/admin-authorization.test.ts`: role boundary coverage across every admin route group.
- `apps/api/tests/admin-recipients.test.ts`: recipient and assignment behavior.
- `apps/api/tests/admin-helpers.test.ts`: manual registration and helper lifecycle behavior.
- `apps/api/tests/admin-requests.test.ts`: oversight filters and on-behalf creation.
- `apps/api/tests/admin-activity-logs.test.ts`: review behavior and audit fields.

### Task 1: Establish the Admin Module and Authorization Boundary

**Files:**
- Create: `apps/api/src/modules/admin/admin-routes.ts`
- Create: `apps/api/src/modules/admin/index.ts`
- Modify: `apps/api/src/app.ts`
- Create: `apps/api/tests/admin-authorization.test.ts`

**Interfaces:**
- Produces: `registerAdminRoutes(app, dependencies)` and a shared `[authenticate, requireRole("ADMIN")]` pre-handler.

- [ ] **Step 1: Write failing authorization tests**

```ts
it.each(["/admin/requests", "/admin/recipients", "/admin/helpers", "/admin/activity-logs"])(
  "protects %s",
  async (url) => {
    expect((await app.inject({ method: "GET", url })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url, headers: helperAuth })).statusCode).toBe(403);
  },
);
```

- [ ] **Step 2: Run the focused test and confirm routes are missing**

Run: `pnpm --filter api test -- admin-authorization.test.ts`

- [ ] **Step 3: Export and register shared admin pre-handlers**

```ts
await app.register(async (admin) => {
  admin.addHook("preHandler", authenticate);
  admin.addHook("preHandler", requireRole("ADMIN"));
  await registerAdminRoutes(admin, dependencies);
}, { prefix: "/admin" });
```

- [ ] **Step 4: Exercise the pre-handlers through a test-only probe route**

In `admin-authorization.test.ts`, register `GET /admin/probe` inside a test-only Fastify plugin using the exported pre-handlers. Assert `401`, `403`, and `200` for unauthenticated, helper, and admin calls respectively; do not add the probe to production routes.

Run: `pnpm --filter api test -- admin-authorization.test.ts && pnpm --filter api typecheck`
Expected: unauthenticated and non-admin denials pass; authenticated admin requests reach handlers.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/admin apps/api/src/app.ts apps/api/tests/admin-authorization.test.ts
git commit -m "feat: add protected admin API boundary"
```

### Task 2: Implement Admin Recipient Management and Assignments

**Files:**
- Create: `apps/api/src/modules/admin/recipients/admin-recipient-repository.ts`
- Create: `apps/api/src/modules/admin/recipients/admin-recipient-service.ts`
- Create: `apps/api/src/modules/admin/recipients/admin-recipient-routes.ts`
- Create: `apps/api/tests/admin-recipients.test.ts`

**Interfaces:**
- Produces: list, create, detail, update, archive, restore, assign-helper, and unassign-helper handlers.
- Consumes: `AdminRecipientSummarySchema`, shared pagination, and the standalone helper profile model from the foundation plan.

- [ ] **Step 1: Write failing list and mutation tests**

Cover `search`, `type`, `helperId`, `includeUnassigned`, `includeArchived`, strict body validation, allowed regions, nullable account link, archive conflicts, restore, inactive-helper denial, duplicate assignment conflict, and unassignment timestamps.

```ts
expect((await post(`/admin/recipients/${recipientId}/archive`)).json().error).toMatchObject({
  code: "CONFLICT",
  reason: "ACTIVE_HELPER_ASSIGNMENT_EXISTS",
});
```

- [ ] **Step 2: Run the focused suite and confirm expected 404 responses**

Run: `pnpm --filter api test -- admin-recipients.test.ts`

- [ ] **Step 3: Implement safe recipient projections**

Return `account: { isLinked: false }` when `requesterUserId` is null; include `userId` only when linked. Never return linked account email, password hash, sessions, or requester-only private fields not named by the admin contract.

- [ ] **Step 4: Implement mutations transactionally**

Archive updates only when no active assignment exists. Assignment checks recipient is active, helper is `ACTIVE`, and no active assignment exists before insertion. Unassignment changes exactly one active row to `ENDED` and sets `activeTo`.

- [ ] **Step 5: Register and verify all eight recipient endpoints**

Run: `pnpm --filter api test -- admin-recipients.test.ts && pnpm --filter api typecheck`
Expected: the entire recipient suite passes.

- [ ] **Step 6: Commit**

```bash
git add apps/api/src/modules/admin/recipients apps/api/tests/admin-recipients.test.ts
git commit -m "feat: implement admin recipient management"
```

### Task 3: Implement Admin-Created Requests and Read-Only Oversight

**Files:**
- Create: `apps/api/src/modules/admin/requests/admin-request-repository.ts`
- Create: `apps/api/src/modules/admin/requests/admin-request-service.ts`
- Create: `apps/api/src/modules/admin/requests/admin-request-routes.ts`
- Create: `apps/api/tests/admin-requests.test.ts`

**Interfaces:**
- Produces: `GET /admin/requests`, `GET /admin/requests/:id`, and `POST /admin/recipients/:id/requests`.

- [ ] **Step 1: Write failing filter and response-shape tests**

Cover search across recipient/helper/notes, comma-separated statuses, recipient, helper, region, requested-time range, cursor ordering, `createdBy`, nullable helper, and admin-only access.

- [ ] **Step 2: Write a failing on-behalf creation test**

```ts
expect(response.statusCode).toBe(201);
expect(response.json()).toMatchObject({ status: "REQUESTED", createdBy: "ADMIN" });
expect(stored).toMatchObject({ requesterUserId: null, createdByAdminId: adminId });
```

Test archived-recipient rejection, future time, strict body fields, and optional active-helper attachment.

- [ ] **Step 3: Run tests and confirm route absence**

Run: `pnpm --filter api test -- admin-requests.test.ts`

- [ ] **Step 4: Implement oversight without any request mutation methods**

Do not expose or inject requester/helper transition services into the admin routes. The only write creates a new row with `REQUESTED` status and a server-derived helper assignment when present.

- [ ] **Step 5: Verify all three routes**

Run: `pnpm --filter api test -- admin-requests.test.ts && pnpm --filter api typecheck`

- [ ] **Step 6: Commit**

```bash
git add apps/api/src/modules/admin/requests apps/api/tests/admin-requests.test.ts
git commit -m "feat: implement admin request oversight"
```

### Task 4: Implement Helper Registration, Editing, and Lifecycle

**Files:**
- Create: `apps/api/src/modules/admin/helpers/admin-helper-repository.ts`
- Create: `apps/api/src/modules/admin/helpers/admin-helper-service.ts`
- Create: `apps/api/src/modules/admin/helpers/admin-helper-routes.ts`
- Create: `apps/api/tests/admin-helpers.test.ts`

**Interfaces:**
- Produces: helper list, create, detail, patch, complete-education, activate, and deactivate handlers.

- [ ] **Step 1: Write failing helper tests**

Cover name/email/region search, status and month filters, summary totals, optional email, required phone and regions, duplicate email conflict, no credentials returned, strict PATCH fields, and all allowed transitions.

```ts
it.each([
  ["APPLIED", "complete-education", "EDUCATED"],
  ["EDUCATED", "activate", "ACTIVE"],
  ["ACTIVE", "deactivate", "INACTIVE"],
  ["INACTIVE", "activate", "ACTIVE"],
])("moves %s with %s", async (from, action, to) => {
  repository.setHelperStatus(helperId, from);
  const response = await app.inject({
    method: "POST",
    url: `/admin/helpers/${helperId}/${action}`,
    headers: adminAuth,
    payload: action === "deactivate" ? { reason: "운영 중지" } : undefined,
  });
  expect(response.statusCode).toBe(200);
  expect(response.json().status).toBe(to);
});
```

Every other transition returns `409 CONFLICT` with `INVALID_HELPER_STATUS_TRANSITION`.

- [ ] **Step 2: Run the helper suite and confirm failures**

Run: `pnpm --filter api test -- admin-helpers.test.ts`

- [ ] **Step 3: Implement account-optional profiles and region replacement**

Create an `APPLIED` profile with no user and no password. Replace service regions transactionally on PATCH after validating uniqueness and allowed values.

- [ ] **Step 4: Implement compare-and-update lifecycle actions and timestamps**

`complete-education` sets `educationCompletedAt`; first activation sets `approvedAt`; reactivation preserves the original approval timestamp. Deactivation retains history and stores the optional reason in the audit record.

- [ ] **Step 5: Verify all seven helper endpoints**

Run: `pnpm --filter api test -- admin-helpers.test.ts && pnpm --filter api typecheck`

- [ ] **Step 6: Commit**

```bash
git add apps/api/src/modules/admin/helpers apps/api/tests/admin-helpers.test.ts
git commit -m "feat: implement admin helper management"
```

### Task 5: Implement Activity-Log Review

**Files:**
- Create: `apps/api/src/modules/admin/activity-logs/admin-activity-log-repository.ts`
- Create: `apps/api/src/modules/admin/activity-logs/admin-activity-log-service.ts`
- Create: `apps/api/src/modules/admin/activity-logs/admin-activity-log-routes.ts`
- Create: `apps/api/src/lib/activity-photo-url.ts`
- Create: `apps/api/tests/admin-activity-logs.test.ts`

**Interfaces:**
- Produces: activity-log list/detail and approve/reject actions, plus authorized photo URL projection.

- [ ] **Step 1: Write failing list and detail tests**

Cover month/status/helper filters, deterministic ordering, thumbnail-only list behavior, full detail photos, GPS data, and absence of raw storage keys.

- [ ] **Step 2: Write failing review transition tests**

Approve and reject only `PENDING_REVIEW`; rejection requires trimmed 1–500 character reason. Assert `reviewedAt`, `reviewedById`, and `reviewNote`; repeated or invalid actions return `ACTIVITY_LOG_NOT_REVIEWABLE`.

- [ ] **Step 3: Run the focused suite and confirm failures**

Run: `pnpm --filter api test -- admin-activity-logs.test.ts`

- [ ] **Step 4: Implement signed/authorized photo URL abstraction and transactional review**

The default local projector may return an API-owned URL such as `/admin/activity-logs/:logId/photos/:photoId`; it must never return `storageKey`. Keep storage signing behind `ActivityPhotoUrlProvider` for later object-storage integration.

- [ ] **Step 5: Verify all four activity-log endpoints**

Run: `pnpm --filter api test -- admin-activity-logs.test.ts && pnpm --filter api typecheck`

- [ ] **Step 6: Commit**

```bash
git add apps/api/src/modules/admin/activity-logs apps/api/src/lib/activity-photo-url.ts apps/api/tests/admin-activity-logs.test.ts
git commit -m "feat: implement admin activity review"
```

### Task 6: Verify the Admin Operations Slice

**Files:**
- Modify: `apps/api/tests/contract-inventory.test.ts`
- Modify: `api-contracts/dolbom-manager-admin-mvp-v1.md`

**Interfaces:**
- Produces: inventory coverage for 22 admin operations endpoints from request oversight through activity-log review.

- [ ] **Step 1: Add all implemented method/path pairs to the inventory test**

Assert the admin route tree includes 3 request, 4 activity-log, 8 recipient, and 7 helper endpoints, and excludes any admin request status override route.

- [ ] **Step 2: Run all admin operation tests**

Run: `pnpm --filter api test -- admin-authorization.test.ts admin-recipients.test.ts admin-requests.test.ts admin-helpers.test.ts admin-activity-logs.test.ts contract-inventory.test.ts`

- [ ] **Step 3: Mark only green endpoints implemented in the admin contract inventory**

Run: `pnpm test && pnpm typecheck && pnpm --filter api build`
Expected: every command exits 0.

- [ ] **Step 4: Commit**

```bash
git add apps/api/tests/contract-inventory.test.ts api-contracts/dolbom-manager-admin-mvp-v1.md
git commit -m "test: verify admin operations contract coverage"
```
