# Admin Dashboard Contract Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Connect `daroli-admin` to the Darori API using the revised 1.1 admin contract, with secure administrator authentication and complete contract-backed operational data.

**Architecture:** Keep dashboard components dependent only on `lib/data`'s `DataSource`; a new `real.ts` translates API payloads and pagination into the dashboard's existing view types. The Fastify API owns validation, authorization, state transitions, persistence, and financial guardrails; the dashboard never queries PostgreSQL or stores session tokens.

**Tech Stack:** Fastify 5, Prisma 7/PostgreSQL 16, Zod 4, Vitest; Next.js 16/React 19/TypeScript/Tailwind/Vitest.

## Global Constraints

- The authoritative API agreement is `api-contracts/dolbom-manager-admin-mvp-v1.md` version `1.1.0-draft`.
- Keep the dashboard pages calling `lib/data` only; do not put `fetch` calls in `app/` or `components/`.
- Use `ADMIN`, `HELPER`, `REQUESTER`; API enum values are uppercase snake case.
- All money is a non-negative integer KRW value; never use floating-point arithmetic for amounts.
- Persist and enforce: one active helper assignment per recipient; recipients archive rather than delete; no admin request-status override; required review/withdrawal rejection reasons.
- Helper status flow is exactly `APPLIED -> EDUCATED -> ACTIVE <-> INACTIVE`; deactivation with active assignments or non-terminal requests returns `409 ACTIVE_HELPER_WORK_EXISTS`.
- The web client uses the HttpOnly `darori_session` cookie and `credentials: "include"`; it must not read/store session tokens.
- Keep `docs/` ignored in `dolbom-service`; this plan and the API contract remain outside that ignored directory.

---

### Task 1: Lock the shared admin contract with executable schemas

**Files:**
- Modify: `packages/contracts/src/index.ts`
- Modify: `packages/contracts/tests/contracts.test.ts`
- Modify: `apps/api/src/lib/errors.ts`

**Interfaces:**
- Produces: exported Zod schemas for admin enums, page envelopes, pagination, all 36 documented `/admin/*` payloads, and the common error envelope.
- Consumes: `api-contracts/dolbom-manager-admin-mvp-v1.md`.

- [ ] **Step 1: Write failing contract tests**

```ts
expect(AdminRecipientSchema.parse({
  id: "10000000-0000-4000-8000-000000000001",
  name: "김아동",
  type: "CHILD",
  age: 9,
  region: "청도읍",
  address: "청도읍 ○○로 21",
  phone: "010-2222-0004",
  careNeeds: null,
  assignedHelper: null,
  account: { isLinked: false },
  isArchived: false,
  createdAt: "2026-08-10T01:00:00Z",
  updatedAt: "2026-08-10T01:00:00Z",
})).toMatchObject({ age: 9, phone: "010-2222-0004" });

expect(() => AdminRecipientSchema.parse({ ...validElderly, age: 72 })).toThrow();
expect(ActivityLogStatusSchema.parse("PENDING_REVIEW")).toBe("PENDING_REVIEW");
expect(SettlementStatusSchema.parse("PENDING")).toBe("PENDING");
```

- [ ] **Step 2: Run the focused test and verify failure**

Run: `pnpm --filter @darori/contracts test`

Expected: FAIL because the admin schemas and enums do not exist.

- [ ] **Step 3: Implement the schemas and stable error reasons**

Export `AdminRecipientSchema`, `AdminHelperSchema`, `AdminRequestSchema`, `AdminActivityLogSchema`, `SettlementSchema`, `WithdrawalSchema`, cursor envelope schemas, `ActivityTypeSchema`, `ACTIVE_HELPER_WORK_EXISTS`, and strict create/update/action request schemas. Use `.strict()` for request bodies and nullable fields exactly as stated in the contract.

- [ ] **Step 4: Run contract tests and workspace typecheck**

Run: `pnpm --filter @darori/contracts test && pnpm typecheck`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts/src/index.ts packages/contracts/tests/contracts.test.ts apps/api/src/lib/errors.ts
git commit -m "feat: add admin API contract schemas"
```

### Task 2: Extend the Prisma model and create migration-safe repositories

**Files:**
- Modify: `apps/api/prisma/schema.prisma`
- Create: `apps/api/prisma/migrations/<timestamp>_admin_operations/migration.sql`
- Modify: `apps/api/prisma/seed.ts`
- Create: `apps/api/src/modules/admin/admin-repository.ts`
- Create: `apps/api/tests/admin-repository.test.ts`

**Interfaces:**
- Produces: database records for recipient `phone`, child `age`, archive timestamps, accountless helper profiles, separate activity types/GPS records, withdrawals, per-month settings, and action audit information.
- Consumes: Task 1 schemas; existing `User`, `HelperProfile`, `Recipient`, `CareAssignment`, `HelpRequest`, `ActivityLog`, and `MonthlySettlement` models.

- [ ] **Step 1: Write repository tests for the required invariants**

```ts
await expect(repository.archiveRecipient(activeRecipientId)).rejects.toMatchObject({
  code: "ACTIVE_HELPER_ASSIGNMENT_EXISTS",
});
await expect(repository.deactivateHelper(activeHelperId)).rejects.toMatchObject({
  code: "ACTIVE_HELPER_WORK_EXISTS",
});
await expect(repository.createRecipient({ type: "ELDERLY", age: 12, ...baseInput })).rejects.toMatchObject({
  code: "VALIDATION_ERROR",
});
```

- [ ] **Step 2: Run the new repository test and verify failure**

Run: `pnpm --filter api test -- admin-repository`

Expected: FAIL because the models and repository do not exist.

- [ ] **Step 3: Add schema and repository implementation**

Add nullable recipient fields `phone`, `age`, `archivedAt`; use an accountless helper profile model rather than creating a fake user/password; add a `Withdrawal` model; add `ActivityType` and optional GPS start/end fields; record admin reviewer/approver IDs and timestamps. Keep foreign-key history intact and add indexes matching the list filters.

- [ ] **Step 4: Migrate, seed, and prove seed data is usable**

Run: `pnpm db:migrate && pnpm db:seed && pnpm --filter api prisma:validate`

Expected: migration succeeds, seed creates one admin, helper, requester, and representative admin-operational records.

- [ ] **Step 5: Run repository tests and commit**

Run: `pnpm --filter api test -- admin-repository`

Expected: PASS.

```bash
git add apps/api/prisma apps/api/src/modules/admin/admin-repository.ts apps/api/tests/admin-repository.test.ts
git commit -m "feat: add admin operations data model"
```

### Task 3: Add administrator authorization and read-only admin API

**Files:**
- Create: `apps/api/src/plugins/admin-auth.ts`
- Create: `apps/api/src/modules/admin/admin-routes.ts`
- Modify: `apps/api/src/app.ts`
- Create: `apps/api/tests/admin-read.test.ts`

**Interfaces:**
- Produces: `GET /admin/dashboard/budget`, `/helpers`, `/recipients`, `/requests`, `/activity-logs`, `/settlements`, `/withdrawals`, and `/settings`, including documented detail routes and cursor metadata.
- Consumes: Task 1 schemas, Task 2 repository, existing session authentication.

- [ ] **Step 1: Write route tests for role protection and read shapes**

```ts
expect((await app.inject({ method: "GET", url: "/admin/helpers" })).statusCode).toBe(401);
expect((await requesterGet("/admin/helpers")).statusCode).toBe(403);
expect((await adminGet("/admin/recipients?unassignedOnly=true&limit=20")).json()).toMatchObject({
  items: expect.any(Array),
  pageInfo: { nextCursor: null, hasMore: false },
});
```

- [ ] **Step 2: Run the route test and verify failure**

Run: `pnpm --filter api test -- admin-read`

Expected: FAIL because `/admin/*` is not registered.

- [ ] **Step 3: Implement authorization, query validation, reads, and dashboard aggregates**

Register a shared `requireAdmin` pre-handler after session authentication. Validate all query strings with Task 1 schemas. For the three dashboard routes, calculate only server-owned aggregates; for list routes return `items` plus `pageInfo`; return `NOT_FOUND` for missing detail resources.

- [ ] **Step 4: Run API tests and build**

Run: `pnpm --filter api test -- admin-read && pnpm --filter api build`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/app.ts apps/api/src/plugins/admin-auth.ts apps/api/src/modules/admin/admin-routes.ts apps/api/tests/admin-read.test.ts
git commit -m "feat: add admin read API"
```

### Task 4: Implement admin operational writes and financial safeguards

**Files:**
- Modify: `apps/api/src/modules/admin/admin-repository.ts`
- Modify: `apps/api/src/modules/admin/admin-routes.ts`
- Create: `apps/api/tests/admin-writes.test.ts`

**Interfaces:**
- Produces: all contract write routes: recipient create/update/archive/restore/assign/unassign/request; helper create/update/education/activate/deactivate; activity-log approve/reject; settlement calculate/approve/cancel; withdrawal mark-paid/reject; settings update.
- Consumes: Tasks 1–3.

- [ ] **Step 1: Write failure-path tests before each state-changing route family**

```ts
expect((await adminPost(`/admin/activity-logs/${pendingId}/reject`, {})).statusCode).toBe(400);
expect((await adminPost(`/admin/activity-logs/${approvedId}/approve`)).json().error.reason)
  .toBe("ACTIVITY_LOG_NOT_REVIEWABLE");
expect((await adminPost(`/admin/settlements/${approvedId}/cancel`)).json().error.reason)
  .toBe("SETTLEMENT_REVERSAL_WOULD_NEGATE_BALANCE");
expect((await adminPost(`/admin/helpers/${activeHelperId}/deactivate`)).json().error.reason)
  .toBe("ACTIVE_HELPER_WORK_EXISTS");
```

- [ ] **Step 2: Run the write test and verify failure**

Run: `pnpm --filter api test -- admin-writes`

Expected: FAIL because write routes have not been added.

- [ ] **Step 3: Implement each write family transactionally**

Use Prisma transactions for assignment replacement checks, review decisions, settlement calculation/approval/cancellation, and withdrawal finalization. Reject invalid status transitions without changing rows. Do not add a route that changes the status of an existing help request.

- [ ] **Step 4: Run all backend verification**

Run: `pnpm test && pnpm typecheck && pnpm --filter api build`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/admin apps/api/tests/admin-writes.test.ts
git commit -m "feat: add admin operational API"
```

### Task 5: Add dashboard API configuration, session protection, and typed HTTP client

**Files:**
- Create: `daroli-admin/.env.example`
- Create: `daroli-admin/lib/api/client.ts`
- Create: `daroli-admin/lib/auth/session.ts`
- Create: `daroli-admin/app/login/page.tsx`
- Modify: `daroli-admin/app/layout.tsx`
- Create: `daroli-admin/tests/api-client.test.ts`

**Interfaces:**
- Produces: `NEXT_PUBLIC_API_URL`, a JSON client that always supplies `credentials: "include"`, and a login/role gate that only renders admin pages for `ADMIN` sessions.
- Consumes: `/auth/login`, `/auth/me`, `/auth/logout` and Task 1 response schemas.

- [ ] **Step 1: Write failing client/session tests**

```ts
expect(requestOptions.credentials).toBe("include");
await expect(requireAdminSession(fetcherReturningRequester)).rejects.toMatchObject({ status: 403 });
await expect(parseApiError({ error: { code: "CONFLICT", reason: "BUDGET_NOT_CONFIGURED", message: "x" } }))
  .resolves.toMatchObject({ code: "CONFLICT", reason: "BUDGET_NOT_CONFIGURED" });
```

- [ ] **Step 2: Run the focused test and verify failure**

Run: `cd /Users/peter/Documents/ChatGPT/porori-app/daroli-admin && npm test -- api-client`

Expected: FAIL because no HTTP/session client exists.

- [ ] **Step 3: Implement the client and login gate**

Use `NEXT_PUBLIC_API_URL ?? "http://localhost:4000"`; parse non-2xx API error envelopes; call `/auth/me` on protected layout initialization; POST `/auth/login` with email/password; redirect to `/login` on unauthenticated/non-admin sessions; add logout through `/auth/logout`. Do not expose real data while session state is unknown.

- [ ] **Step 4: Run tests, lint, and production build**

Run: `npm test && npm run lint && npm run build`

Expected: PASS.

- [ ] **Step 5: Commit in the dashboard repository**

```bash
git add .env.example lib/api lib/auth app/login/page.tsx app/layout.tsx tests/api-client.test.ts
git commit -m "feat: add admin API session client"
```

### Task 6: Implement the `DataSource` real adapter without changing page ownership

**Files:**
- Create: `daroli-admin/lib/data/real.ts`
- Modify: `daroli-admin/lib/data/index.ts`
- Modify: `daroli-admin/lib/status.ts`
- Modify: `daroli-admin/lib/types.ts`
- Create: `daroli-admin/lib/data/real.test.ts`

**Interfaces:**
- Produces: `realDataSource: DataSource` that converts API `helper`/`withdrawal` shapes into dashboard `manager`/`payout` types and retrieves every cursor page when an existing page expects an array.
- Consumes: Task 5 client and all Task 3–4 routes.

- [ ] **Step 1: Write adapter mapping tests**

```ts
expect(toRecipient(apiRecipient)).toMatchObject({
  addressDetail: "청도읍 고수리 100",
  phone: "010-2222-0001",
  age: null,
  managerId: "10000000-0000-4000-8000-000000000010",
});
expect(toActivityLog(apiLog).status).toBe(LOG_STATUS.PENDING_REVIEW);
expect(toSettlement(apiSettlement).status).toBe(SETTLEMENT_STATUS.PENDING);
```

- [ ] **Step 2: Run the adapter test and verify failure**

Run: `cd /Users/peter/Documents/ChatGPT/porori-app/daroli-admin && npm test -- real`

Expected: FAIL because the adapter and normalized statuses do not exist.

- [ ] **Step 3: Implement complete data mappings**

Rename the dashboard constants to contract values (`PENDING_REVIEW`, `PENDING`, `EMERGENCY`) while preserving Korean labels. Map recipient `address` to `addressDetail`; map helper summary counters to manager counters; map withdrawal fields to payout fields. Implement recipient create/edit assignment choreography with documented `assign-helper`/`unassign-helper` endpoints and map `deleteRecipient` to archive.

- [ ] **Step 4: Turn on real mode only when explicitly configured**

```ts
export const db: DataSource =
  process.env.NEXT_PUBLIC_USE_REAL_API === "true" ? realDataSource : mockDataSource;
```

Keep mock mode as the default so preview deployments never use real operational data accidentally.

- [ ] **Step 5: Run complete dashboard verification and commit**

Run: `npm test && npm run lint && npm run build`

Expected: PASS.

```bash
git add lib/data lib/status.ts lib/types.ts
git commit -m "feat: connect dashboard data source to admin API"
```

### Task 7: Configure local integration and validate the complete administrator flow

**Files:**
- Modify: `dolbom-service/.env.example`
- Modify: `dolbom-service/README.md`
- Modify: `daroli-admin/.env.example`
- Create: `daroli-admin/tests/live-admin-smoke.mjs`

**Interfaces:**
- Produces: reproducible local setup using API port 4000, requester/helper Expo web port 8081, admin web port 3000, and the seeded admin account.
- Consumes: Tasks 1–6.

- [ ] **Step 1: Write the browser smoke test for the true user journey**

```js
await page.goto("http://localhost:3000/login");
await page.getByLabel("이메일").fill("admin@example.com");
await page.getByLabel("비밀번호").fill(process.env.SEED_DEMO_PASSWORD);
await page.getByRole("button", { name: "로그인" }).click();
await expect(page.getByRole("heading", { name: "관리자 대시보드" })).toBeVisible();
await page.goto("http://localhost:3000/recipients");
await expect(page.getByText("대상자 관리")).toBeVisible();
```

- [ ] **Step 2: Configure CORS and environment files**

Set `WEB_ORIGIN="http://localhost:8081,http://localhost:3000"` in the backend example; set `NEXT_PUBLIC_API_URL=http://localhost:4000` and `NEXT_PUBLIC_USE_REAL_API=true` in the dashboard example. Document `npm install --legacy-peer-deps` for the known `react-simple-maps` peer declaration.

- [ ] **Step 3: Bring up a clean local environment**

Run: `pnpm db:up && pnpm db:migrate && pnpm db:seed`

Run API: `pnpm dev:api`

Run dashboard: `cd /Users/peter/Documents/ChatGPT/porori-app/daroli-admin && npm run dev`

- [ ] **Step 4: Run the browser smoke test and safety checks**

Run: `SEED_DEMO_PASSWORD=dev-password-only node tests/live-admin-smoke.mjs`

Expected: admin login succeeds, refresh retains the cookie session, protected routes reject a requester session, archive/approval/rejection actions show correct errors, and logout returns to login.

- [ ] **Step 5: Run final verification and commit documentation/configuration**

Run: `pnpm test && pnpm typecheck && pnpm --filter api build`

Run: `cd /Users/peter/Documents/ChatGPT/porori-app/daroli-admin && npm test && npm run lint && npm run build`

Expected: PASS.

```bash
git add .env.example README.md
git commit -m "docs: add local admin dashboard integration setup"
```

## Delivery Checks

- Every one of the 36 `/admin/*` contract routes returns the documented success/error envelope and requires an `ADMIN` session.
- The dashboard real adapter uses every documented field and preserves its existing pages, labels, and mock-mode demo behavior.
- No direct database access, browser-readable session token, request-status override endpoint, hard recipient deletion, or unsafe financial transition is introduced.
- The seeded `admin@example.com` account can sign in to `http://localhost:3000`, see real data, and complete the browser smoke flow.
