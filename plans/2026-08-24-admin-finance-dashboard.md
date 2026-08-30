# Admin Finance and Dashboard Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the admin contract's system settings, monthly settlements, withdrawal processing, and three dashboard aggregate endpoints.

**Architecture:** Treat settings as a singleton, settlement calculation as an idempotent month-level transaction, and withdrawal processing as an internal ledger over externally executed bank payments. Dashboard services use read-only aggregate repositories and share one Asia/Seoul month-range utility so all KPIs use identical boundaries.

**Tech Stack:** Node.js 22+, TypeScript 6, Fastify 5, Zod 4, Prisma 7, PostgreSQL, Vitest, pnpm workspaces.

## Global Constraints

- Monetary values are nonnegative integer KRW; no floating-point persistence or arithmetic.
- `month` is `YYYY-MM`; omitted dashboard month means the current month in `Asia/Seoul`.
- Only approved activity logs contribute to settlement calculations.
- Recalculation creates or updates only `PENDING` settlements and skips `APPROVED` or `CANCELLED` records.
- Approving a settlement increases withdrawable balance; cancelling approval must not make balance negative.
- Withdrawal endpoints record externally performed transfers and never call a bank or payment provider.
- Rejecting a requested withdrawal restores its reserved amount; marking it paid consumes the reserved amount permanently.
- `null` budget means unconfigured and is distinct from integer `0`.
- Dashboard usage ratios are JSON numbers rounded to four decimal places; divide-by-zero results are `null`.

---

## File Structure

- `apps/api/src/lib/month-range.ts`: Asia/Seoul month parsing and six-month series boundaries.
- `apps/api/src/lib/money.ts`: integer guards, safe sums, ratios, and remaining-count calculations.
- `apps/api/src/modules/admin/settings/admin-settings-{repository,service,routes}.ts`: singleton settings read/write.
- `apps/api/src/modules/admin/settlements/admin-settlement-{repository,service,routes}.ts`: settlement list/detail/calculate/approve/cancel.
- `apps/api/src/modules/admin/withdrawals/admin-withdrawal-{repository,service,routes}.ts`: withdrawal list/detail/mark-paid/reject.
- `apps/api/src/modules/admin/dashboard/admin-dashboard-{repository,service,routes}.ts`: budget, helper, recipient, trend, and region aggregates.
- `apps/api/tests/admin-settings.test.ts`: settings validation and authorization.
- `apps/api/tests/admin-settlements.test.ts`: idempotent calculation and ledger invariants.
- `apps/api/tests/admin-withdrawals.test.ts`: state transitions and balance restoration.
- `apps/api/tests/admin-dashboard.test.ts`: exact KPI equations and month boundaries.

### Task 1: Add Month and Money Primitives

**Files:**
- Create: `apps/api/src/lib/month-range.ts`
- Create: `apps/api/src/lib/money.ts`
- Create: `apps/api/tests/month-money.test.ts`

**Interfaces:**
- Produces: `parseSeoulMonth(month?, now?)`, `previousMonths(month, count)`, `sumWon(values)`, `ratio(numerator, denominator)`, and `remainingActivityCount(remainingBudget, unitPrice)`.

- [ ] **Step 1: Write failing boundary and arithmetic tests**

```ts
expect(parseSeoulMonth("2026-08")).toEqual({
  label: "2026-08",
  startUtc: new Date("2026-07-31T15:00:00.000Z"),
  endUtc: new Date("2026-08-31T15:00:00.000Z"),
});
expect(ratio(1, 3)).toBe(0.3333);
expect(ratio(0, 0)).toBeNull();
expect(remainingActivityCount(19_999, 10_000)).toBe(1);
```

- [ ] **Step 2: Run the focused tests and confirm missing exports**

Run: `pnpm --filter api test -- month-money.test.ts`

- [ ] **Step 3: Implement strict parsing and safe integer arithmetic**

Reject invalid calendar months and values outside JavaScript safe integers with `400 VALIDATION_ERROR`. Never use locale-dependent date parsing.

- [ ] **Step 4: Run tests and type-check**

Run: `pnpm --filter api test -- month-money.test.ts && pnpm --filter api typecheck`

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/lib/month-range.ts apps/api/src/lib/money.ts apps/api/tests/month-money.test.ts
git commit -m "feat: add month and money domain utilities"
```

### Task 2: Implement System Settings

**Files:**
- Create: `apps/api/src/modules/admin/settings/admin-settings-repository.ts`
- Create: `apps/api/src/modules/admin/settings/admin-settings-service.ts`
- Create: `apps/api/src/modules/admin/settings/admin-settings-routes.ts`
- Create: `apps/api/tests/admin-settings.test.ts`

**Interfaces:**
- Produces: `GET /admin/settings` and `PUT /admin/settings` with `SystemSettingsSchema`.

- [ ] **Step 1: Write failing settings tests**

Cover missing singleton defaults, positive integer unit price, nullable nonnegative budgets, valid zero budgets, strict-body rejection, admin audit ID, and non-admin denial.

- [ ] **Step 2: Run the focused suite and confirm route absence**

Run: `pnpm --filter api test -- admin-settings.test.ts`

- [ ] **Step 3: Implement singleton upsert**

```ts
return prisma.systemSettings.upsert({
  where: { id: "singleton" },
  create: { id: "singleton", ...input, updatedById: adminId },
  update: { ...input, updatedById: adminId },
});
```

- [ ] **Step 4: Register and verify both routes**

Run: `pnpm --filter api test -- admin-settings.test.ts && pnpm --filter api typecheck`

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/admin/settings apps/api/tests/admin-settings.test.ts
git commit -m "feat: implement admin system settings"
```

### Task 3: Implement Settlement Reads and Idempotent Calculation

**Files:**
- Create: `apps/api/src/modules/admin/settlements/admin-settlement-repository.ts`
- Create: `apps/api/src/modules/admin/settlements/admin-settlement-service.ts`
- Create: `apps/api/src/modules/admin/settlements/admin-settlement-routes.ts`
- Create: `apps/api/tests/admin-settlements.test.ts`

**Interfaces:**
- Produces: settlement list/detail, `calculateSettlements(month, adminId)`, and exact summary totals.

- [ ] **Step 1: Write failing list and calculation tests**

Cover required month, filters, cursor ordering, helper projection, summary totals, missing unit price, approved-log-only counts, zero-activity helper exclusion, create/update/skip counts, and repeated calculation idempotency.

```ts
expect(secondRun.json()).toMatchObject({
  createdCount: 0,
  updatedPendingCount: 3,
  skippedApprovedCount: 2,
});
```

- [ ] **Step 2: Run the focused suite and confirm failures**

Run: `pnpm --filter api test -- admin-settlements.test.ts`

- [ ] **Step 3: Implement month-level calculation in one transaction**

Lock the settings singleton and the month's settlement rows. Group approved activity logs by helper, calculate `amount = activityCount * activityUnitPrice`, upsert pending rows, and skip non-pending rows. Persist `unitPrice` on each settlement so later settings changes do not rewrite historical math.

- [ ] **Step 4: Verify list, detail, and calculation routes**

Run: `pnpm --filter api test -- admin-settlements.test.ts && pnpm --filter api typecheck`

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/admin/settlements apps/api/tests/admin-settlements.test.ts
git commit -m "feat: calculate monthly helper settlements"
```

### Task 4: Implement Settlement Approval and Cancellation Ledger Rules

**Files:**
- Modify: `apps/api/src/modules/admin/settlements/admin-settlement-repository.ts`
- Modify: `apps/api/src/modules/admin/settlements/admin-settlement-service.ts`
- Modify: `apps/api/src/modules/admin/settlements/admin-settlement-routes.ts`
- Modify: `apps/api/tests/admin-settlements.test.ts`

**Interfaces:**
- Produces: `POST /admin/settlements/:id/approve`, `POST /admin/settlements/:id/cancel`, and `withdrawableBalance(helperId)`.

- [ ] **Step 1: Write failing transition and balance tests**

Assert only `PENDING -> APPROVED` and `APPROVED -> CANCELLED`; persist admin IDs/timestamps; repeated actions return `SETTLEMENT_NOT_PENDING`; cancellation that would make approved settlements minus requested/paid withdrawals negative returns `SETTLEMENT_REVERSAL_WOULD_NEGATE_BALANCE`.

- [ ] **Step 2: Run the focused suite and confirm action routes fail**

Run: `pnpm --filter api test -- admin-settlements.test.ts`

- [ ] **Step 3: Implement serializable transactions**

Compute the helper ledger and compare-and-update the settlement inside one transaction. Do not infer payment from `MonthlySettlement.status`; withdrawal status owns payment completion.

- [ ] **Step 4: Verify settlement actions**

Run: `pnpm --filter api test -- admin-settlements.test.ts && pnpm --filter api typecheck`

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/admin/settlements apps/api/tests/admin-settlements.test.ts
git commit -m "feat: approve and reverse helper settlements"
```

### Task 5: Implement Withdrawal Processing

**Files:**
- Create: `apps/api/src/modules/admin/withdrawals/admin-withdrawal-repository.ts`
- Create: `apps/api/src/modules/admin/withdrawals/admin-withdrawal-service.ts`
- Create: `apps/api/src/modules/admin/withdrawals/admin-withdrawal-routes.ts`
- Create: `apps/api/tests/admin-withdrawals.test.ts`

**Interfaces:**
- Produces: withdrawal list/detail, mark-paid, reject, and a shared ledger query consumed by helper statistics and dashboards.

- [ ] **Step 1: Write failing read and transition tests**

Cover month/status/helper filters, cursor ordering, requested balance reservation, optional `paidAt`, default server time, required 1–500 rejection reason, terminal-state conflicts, audit admin, and rejection balance restoration.

```ts
expect((await post(`/admin/withdrawals/${id}/reject`, { reason: " " })).statusCode).toBe(400);
expect((await post(`/admin/withdrawals/${id}/mark-paid`, {})).json().status).toBe("PAID");
```

- [ ] **Step 2: Run the focused suite and confirm route absence**

Run: `pnpm --filter api test -- admin-withdrawals.test.ts`

- [ ] **Step 3: Implement compare-and-update `REQUESTED` transitions**

`mark-paid` sets `PAID` and `paidAt`; `reject` sets `REJECTED`, reason, and `rejectedAt`. Neither action performs external I/O.

- [ ] **Step 4: Verify all four withdrawal routes**

Run: `pnpm --filter api test -- admin-withdrawals.test.ts && pnpm --filter api typecheck`

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/admin/withdrawals apps/api/tests/admin-withdrawals.test.ts
git commit -m "feat: implement admin withdrawal processing"
```

### Task 6: Implement Dashboard Aggregates

**Files:**
- Create: `apps/api/src/modules/admin/dashboard/admin-dashboard-repository.ts`
- Create: `apps/api/src/modules/admin/dashboard/admin-dashboard-service.ts`
- Create: `apps/api/src/modules/admin/dashboard/admin-dashboard-routes.ts`
- Create: `apps/api/tests/admin-dashboard.test.ts`

**Interfaces:**
- Produces: budget, helper, and recipient dashboard responses with shared region statistics.

- [ ] **Step 1: Write failing budget KPI tests using fixed fixtures**

Assert pending review count, estimated cost, paid withdrawals, approved unpaid settlements, pending settlement amount, remaining budgets, average activity payment, estimated remaining count, and `null` propagation for unconfigured budgets.

Use the contract/PDF equations exactly: estimated monthly activity cost is approved activity count times unit price; approved total is the sum of non-cancelled approved settlements; remaining budget is configured budget minus approved total; usage rate is approved total divided by configured budget; average activity payment is approved total divided by its settlement activity count; estimated remaining activity count is floor of remaining budget divided by unit price.

- [ ] **Step 2: Write failing helper and recipient dashboard tests**

Assert active helper count, payment rows, child/elderly counts, submitted/approved activity counts, exactly six chronological trend months, and `isUnderstaffed = recipientCount > 0 && (activeHelperCount === 0 || recipientCount >= activeHelperCount * 3)`.

Count a log as submitted when `submittedAt` is non-null regardless of its later review status; count it as approved only when `status === "APPROVED"`.

- [ ] **Step 3: Run the dashboard suite and confirm route absence**

Run: `pnpm --filter api test -- admin-dashboard.test.ts`

- [ ] **Step 4: Implement aggregate repository queries and pure response calculations**

Return region labels and counts only; do not return GeoJSON. Reuse one region aggregate for helper and recipient dashboards to prevent inconsistent staffing results.

- [ ] **Step 5: Verify all three dashboard routes**

Run: `pnpm --filter api test -- admin-dashboard.test.ts && pnpm --filter api typecheck`

- [ ] **Step 6: Commit**

```bash
git add apps/api/src/modules/admin/dashboard apps/api/tests/admin-dashboard.test.ts
git commit -m "feat: implement admin dashboard metrics"
```

### Task 7: Verify Complete Two-Contract Coverage

**Files:**
- Modify: `apps/api/tests/contract-inventory.test.ts`
- Modify: `api-contracts/dolbom-manager-admin-mvp-v1.md`
- Modify: `README.md`

**Interfaces:**
- Produces: automated presence checks for all 52 documented routes and updated implementation-status inventories.

- [ ] **Step 1: Complete the route inventory assertion**

Assert all 4 shared, 12 requester/helper-only, and 36 admin-only method/path pairs. Assert no undocumented admin request transition endpoint is present.

- [ ] **Step 2: Run all behavior and inventory tests**

Run: `pnpm test`
Expected: all contract, auth, requester/helper, admin operations, finance, dashboard, and inventory tests pass with zero failures.

- [ ] **Step 3: Run compilation and schema verification**

Run: `pnpm typecheck && pnpm --filter api build`

Run: `DATABASE_URL='postgresql://darori:darori_dev@localhost:5432/darori?schema=public' pnpm --filter api prisma:validate`
Expected: every command exits 0.

- [ ] **Step 4: Run migration and seeded HTTP smoke checks against a disposable local database**

Run: `pnpm db:up && pnpm db:migrate:deploy && pnpm db:seed`

Verify login for requester, helper, and admin; one successful call in every route group; role denials; requester/helper 404 scoping; one full request transition; one activity approval; one settlement calculation/approval; and one withdrawal payment record.

- [ ] **Step 5: Update documentation status only after the smoke checks pass**

Mark each endpoint implemented in both contract inventories and update README commands and module status. Do not alter the contract payloads to fit an implementation mismatch.

- [ ] **Step 6: Commit**

```bash
git add apps/api/tests/contract-inventory.test.ts api-contracts README.md
git commit -m "test: verify complete API contract implementation"
```
