# Contract Backend Foundations and Requester/Helper Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement every non-admin endpoint in `api-contracts/requester-helper-mvp-v1.md` and establish the shared data and runtime foundations required by the admin contract.

**Architecture:** Keep Fastify routes thin, place domain rules in focused services, and hide Prisma behind repository interfaces so route and service tests can use deterministic in-memory implementations. Shared Zod schemas remain the executable transport boundary; Prisma remains the persistence boundary.

**Tech Stack:** Node.js 22+, TypeScript 6, Fastify 5, Zod 4, Prisma 7, PostgreSQL, Vitest, pnpm workspaces.

## Global Constraints

- Treat both files in `api-contracts/` as authoritative; response fields, enum values, status transitions, and stable error reasons must match exactly.
- Browser authentication uses the HttpOnly `darori_session` cookie; native authentication uses the existing opaque bearer token.
- Clients never submit actor IDs, role, server-owned status, sender ID, or server timestamps.
- Requester/helper scoped resources return `404 NOT_FOUND` for both missing and unauthorized IDs.
- Public timestamps are RFC 3339 UTC strings; money is integer KRW; list limits are 1–50 with opaque cursors.
- Preserve the one-active-helper-per-recipient invariant.
- Do not stage or commit `docs/`, `.env`, generated Prisma output, `dist/`, or `node_modules/`.

---

## File Structure

- `packages/contracts/src/common.ts`: IDs, timestamps, pagination, error envelope, and stable error reasons.
- `packages/contracts/src/auth.ts`: existing login and current-user schemas.
- `packages/contracts/src/recipients.ts`: requester/helper recipient response schemas.
- `packages/contracts/src/requests.ts`: request payloads, views, actions, and message schemas.
- `packages/contracts/src/admin.ts`: admin enum and model foundations consumed by later plans.
- `packages/contracts/src/index.ts`: compatibility-preserving public exports.
- `apps/api/src/lib/pagination.ts`: cursor encoding, decoding, and bounded limit parsing.
- `apps/api/src/modules/recipients/recipient-repository.ts`: recipient persistence interface and Prisma implementation.
- `apps/api/src/modules/recipients/recipient-service.ts`: requester/helper scope and safe projections.
- `apps/api/src/modules/recipients/recipient-routes.ts`: the two public recipient routes.
- `apps/api/src/modules/requests/request-repository.ts`: request/message persistence interface and Prisma implementation.
- `apps/api/src/modules/requests/request-service.ts`: lifecycle, assignment, visibility, and action availability.
- `apps/api/src/modules/requests/request-routes.ts`: the ten request and message routes.
- `apps/api/tests/support/memory-auth-repository.ts`: reusable authenticated test identities and sessions.
- `apps/api/tests/support/memory-care-repository.ts`: deterministic recipient, assignment, request, and message state.
- `apps/api/tests/recipients.test.ts`: recipient authorization and projection tests.
- `apps/api/tests/requests.test.ts`: request creation, transitions, messages, pagination, and denials.

### Task 1: Split and Complete Executable Transport Contracts

**Files:**
- Create: `packages/contracts/src/common.ts`
- Create: `packages/contracts/src/auth.ts`
- Create: `packages/contracts/src/recipients.ts`
- Create: `packages/contracts/src/requests.ts`
- Create: `packages/contracts/src/admin.ts`
- Modify: `packages/contracts/src/index.ts`
- Modify: `packages/contracts/tests/contracts.test.ts`

**Interfaces:**
- Produces: `PaginationQuerySchema`, `PageInfoSchema`, `RecipientSummarySchema`, `RecipientDetailSchema`, `CreateRequestSchema`, `RequestDetailSchema`, `RequestMessageSchema`, and `ApiErrorReasonSchema`.
- Preserves: all current exports from `@darori/contracts`.

- [ ] **Step 1: Write failing schema tests**

```ts
expect(CreateRequestSchema.safeParse({
  careType: "COMPANIONSHIP",
  requestedFor: "2026-09-01T05:00:00Z",
  exactTimeRequired: false,
  notes: null,
}).success).toBe(true);
expect(CreateRequestSchema.safeParse({
  careType: "COMPANIONSHIP",
  requestedFor: "2026-09-01T05:00:00Z",
  exactTimeRequired: false,
  helperId: crypto.randomUUID(),
}).success).toBe(false);
expect(PaginationQuerySchema.parse({ limit: "50" }).limit).toBe(50);
expect(PaginationQuerySchema.safeParse({ limit: "51" }).success).toBe(false);
```

- [ ] **Step 2: Run the contract test and confirm it fails because the new exports do not exist**

Run: `pnpm --filter @darori/contracts test`

- [ ] **Step 3: Implement strict Zod schemas and compatibility exports**

```ts
export const PaginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).optional(),
}).strict();

export const CreateRequestSchema = z.object({
  careType: PublicCareTypeSchema,
  requestedFor: Rfc3339Schema,
  exactTimeRequired: z.boolean(),
  notes: z.string().trim().max(2000).nullable(),
}).strict();
```

- [ ] **Step 4: Run contract tests and type-checks**

Run: `pnpm --filter @darori/contracts test && pnpm --filter @darori/contracts typecheck`
Expected: all contract tests pass and the package type-check exits 0.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts
git commit -m "feat: add executable care API contracts"
```

### Task 2: Migrate the Domain Model for Both Contracts

**Files:**
- Modify: `apps/api/prisma/schema.prisma`
- Create: `apps/api/prisma/migrations/20260824090000_contract_backend/migration.sql`
- Modify: `apps/api/prisma/seed.ts`

**Interfaces:**
- Produces: account-optional `HelperProfile.id`, nullable `HelperProfile.userId`, archived recipients, admin-created requests, withdrawal requests, and review audit fields.
- Consumed by: every repository in this and the two admin plans.

- [ ] **Step 1: Add a schema-validation test command to the task checklist and run the unchanged schema**

Run: `DATABASE_URL='postgresql://darori:darori_dev@localhost:5432/darori?schema=public' pnpm --filter api prisma:validate`
Expected: current schema passes, establishing the pre-change baseline.

- [ ] **Step 2: Change helper identity from a user-owned primary key to a standalone profile ID**

```prisma
model HelperProfile {
  id           String  @id @default(uuid())
  userId       String? @unique
  name         String
  phone        String
  email        String?
  user         User?   @relation(fields: [userId], references: [id], onDelete: SetNull)
  // existing status, region, assignment, settlement, and timestamp fields remain
}
```

Update `HelperServiceRegion.helperId`, `CareAssignment.helperId`, `HelpRequest.helperId`, `ActivityLog.helperId`, and `MonthlySettlement.helperId` to reference `HelperProfile.id`. Preserve existing helper IDs during SQL migration by initially setting `HelperProfile.id = HelperProfile.userId`.

- [ ] **Step 3: Add recipient, request, withdrawal, and audit fields**

```prisma
enum WithdrawalStatus { REQUESTED PAID REJECTED }

model Recipient {
  contactPhone      String?
  archivedAt        DateTime?
  archivedByAdminId String?
}

model HelpRequest {
  requesterUserId String?
  createdByAdminId String?
  // exactly one creator is enforced by a SQL CHECK constraint
}

model WithdrawalRequest {
  id              String           @id @default(uuid())
  helperId        String
  amount          Int
  status          WithdrawalStatus @default(REQUESTED)
  rejectionReason String?
  requestedAt     DateTime         @default(now())
  paidAt          DateTime?
  rejectedAt      DateTime?
  reviewedById    String?
}
```

Add `reviewedById` to `ActivityLog`, and `approvedById`, `cancelledAt`, and `cancelledById` to `MonthlySettlement`. Add nonnegative amount checks and indexes used by month/status filters.
Remove the unused public `PAID` value from `SettlementStatus` after migrating any existing rows; payment completion belongs only to `WithdrawalStatus.PAID`.
Add a unique constraint on nullable `Recipient.requesterUserId`; PostgreSQL permits multiple `null` values while enforcing the requester contract's maximum of one linked recipient per requester account.

- [ ] **Step 4: Update seed data without fabricating credentials**

Create one linked helper profile, one manually registered helper profile with `userId: null`, one linked recipient, and one phone-only recipient. Seed requests use either `requesterUserId` or `createdByAdminId`, never both.

- [ ] **Step 5: Generate and validate Prisma Client**

Run: `DATABASE_URL='postgresql://darori:darori_dev@localhost:5432/darori?schema=public' pnpm --filter api prisma:generate`

Run: `DATABASE_URL='postgresql://darori:darori_dev@localhost:5432/darori?schema=public' pnpm --filter api prisma:validate`
Expected: generation and validation both exit 0.

- [ ] **Step 6: Commit**

```bash
git add apps/api/prisma
git commit -m "feat: align care domain schema with API contracts"
```

### Task 3: Add Shared Pagination, Errors, and Test Authentication Support

**Files:**
- Modify: `apps/api/src/lib/errors.ts`
- Create: `apps/api/src/lib/pagination.ts`
- Create: `apps/api/tests/support/memory-auth-repository.ts`
- Modify: `apps/api/tests/auth.test.ts`

**Interfaces:**
- Produces: `AppError.reason`, `parsePageQuery()`, `encodeCursor()`, `decodeCursor()`, and reusable `loginAs(app, role)` test support.

- [ ] **Step 1: Write failing error and pagination tests**

```ts
expect(new AppError(409, "CONFLICT", "No assignment", "NO_ACTIVE_HELPER_ASSIGNMENT").reason)
  .toBe("NO_ACTIVE_HELPER_ASSIGNMENT");
expect(decodeCursor(encodeCursor({ sort: "2026-09-01T00:00:00.000Z", id })))
  .toEqual({ sort: "2026-09-01T00:00:00.000Z", id });
```

- [ ] **Step 2: Run API tests and confirm the constructor/signatures fail**

Run: `pnpm --filter api test`

- [ ] **Step 3: Implement stable reasons and tamper-safe cursor parsing**

Include `reason` only when defined in the error envelope. Reject malformed cursors with `400 VALIDATION_ERROR`; never expose raw decoding errors.

- [ ] **Step 4: Extract the memory auth repository and preserve all eight existing auth tests**

Run: `pnpm --filter api test && pnpm --filter api typecheck`
Expected: existing auth behavior remains green.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/lib apps/api/tests
git commit -m "refactor: add shared API runtime primitives"
```

### Task 4: Implement Scoped Recipient Reads

**Files:**
- Create: `apps/api/src/modules/recipients/recipient-repository.ts`
- Create: `apps/api/src/modules/recipients/recipient-service.ts`
- Create: `apps/api/src/modules/recipients/recipient-routes.ts`
- Modify: `apps/api/src/modules/recipients/index.ts`
- Modify: `apps/api/src/app.ts`
- Create: `apps/api/tests/recipients.test.ts`

**Interfaces:**
- Produces: `RecipientRepository.listVisible(actor, page)`, `RecipientRepository.findVisible(actor, recipientId)`, and `registerRecipientRoutes()`.

- [ ] **Step 1: Write failing route tests for requester and helper visibility**

```ts
expect((await app.inject({ method: "GET", url: "/recipients", headers: requesterAuth })).json().items)
  .toHaveLength(1);
expect((await app.inject({ method: "GET", url: `/recipients/${otherRecipientId}`, headers: helperAuth })).statusCode)
  .toBe(404);
```

Cover requester zero-or-one scope, active assignment scope, archived exclusion, nullable details, pagination, `401`, `403 ADMIN`, and safe-field projection.

- [ ] **Step 2: Run the recipient tests and confirm the routes return 404**

Run: `pnpm --filter api test -- recipients.test.ts`

- [ ] **Step 3: Implement repository queries and service projections**

Use server-derived `request.auth.user.id`. A helper lookup resolves `HelperProfile.userId` before assignment filtering. Detail responses expose address, contact phone, and care needs only inside the authorized scope.

- [ ] **Step 4: Register routes with `requireAuth` plus `requireAnyRole(["REQUESTER", "HELPER"])`**

Run: `pnpm --filter api test -- recipients.test.ts && pnpm --filter api typecheck`
Expected: all recipient tests pass.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/recipients apps/api/src/app.ts apps/api/tests/recipients.test.ts
git commit -m "feat: implement scoped recipient API"
```

### Task 5: Implement Request Reads and Requester Creation

**Files:**
- Create: `apps/api/src/modules/requests/request-repository.ts`
- Create: `apps/api/src/modules/requests/request-service.ts`
- Create: `apps/api/src/modules/requests/request-routes.ts`
- Modify: `apps/api/src/modules/requests/index.ts`
- Modify: `apps/api/src/app.ts`
- Create: `apps/api/tests/requests.test.ts`

**Interfaces:**
- Produces: `listRequests`, `getRequest`, `createRequesterRequest`, `toRequestListItem`, `toRequestDetail`, and `availableActions`.

- [ ] **Step 1: Write failing tests for list, detail, and creation**

Cover deterministic `requestedFor,id` ordering, status filter, requester ownership, helper assignment, forbidden admin access, future timestamp validation, active assignment derivation, actor-field rejection, and both contract conflict reasons.

```ts
expect(response.json().error).toMatchObject({
  code: "CONFLICT",
  reason: "NO_ACTIVE_HELPER_ASSIGNMENT",
});
```

- [ ] **Step 2: Run the focused tests and confirm route absence**

Run: `pnpm --filter api test -- requests.test.ts`

- [ ] **Step 3: Implement request projections and action calculation as pure functions**

```ts
export function availableActions(request: RequestState, actor: Actor): AvailableAction[] {
  if (actor.role === "REQUESTER") return requesterActions(request);
  return helperActions(request, actor.helperStatus);
}
```

- [ ] **Step 4: Implement transactional request creation**

Look up the authenticated requester's non-archived recipient, then its single active assignment and active helper profile. Create `REQUESTED` with `requesterUserId` set and `createdByAdminId` null.

- [ ] **Step 5: Register and verify the three routes**

Run: `pnpm --filter api test -- requests.test.ts && pnpm --filter api typecheck`
Expected: list, creation, and detail cases pass.

- [ ] **Step 6: Commit**

```bash
git add apps/api/src/modules/requests apps/api/src/app.ts apps/api/tests/requests.test.ts
git commit -m "feat: implement request reads and creation"
```

### Task 6: Implement Request Actions and Messages

**Files:**
- Modify: `apps/api/src/modules/requests/request-repository.ts`
- Modify: `apps/api/src/modules/requests/request-service.ts`
- Modify: `apps/api/src/modules/requests/request-routes.ts`
- Modify: `apps/api/tests/requests.test.ts`

**Interfaces:**
- Produces: `acceptRequest`, `proposeTime`, `confirmTime`, `cancelRequest`, `completeRequest`, `listMessages`, and `sendMessage`.

- [ ] **Step 1: Add a failing table-driven transition test**

```ts
it.each([
  ["accept", "REQUESTED", "CONFIRMED"],
  ["propose-time", "REQUESTED", "PROPOSED"],
  ["confirm-time", "PROPOSED", "CONFIRMED"],
  ["cancel", "REQUESTED", "CANCELLED"],
  ["complete", "CONFIRMED", "COMPLETED"],
])("applies %s only from %s", async (action, initial, expected) => {
  repository.setRequestStatus(requestId, initial);
  const response = await app.inject({
    method: "POST",
    url: `/requests/${requestId}/${action}`,
    headers: action === "confirm-time" || action === "cancel" ? requesterAuth : helperAuth,
    payload: action === "propose-time" ? { proposedFor: futureTime } : undefined,
  });
  expect(response.statusCode).toBe(200);
  expect(response.json().status).toBe(expected);
});
```

Add negative cases for wrong role, unassigned helper, inactive helper, exact-time proposal, invalid transition, closed message thread, and unauthorized 404 behavior.

- [ ] **Step 2: Run the focused suite and confirm failures identify missing actions**

Run: `pnpm --filter api test -- requests.test.ts`

- [ ] **Step 3: Implement compare-and-update transitions**

Each repository update includes the required current status in its predicate. If the update count is zero, refetch within the transaction and return `INVALID_REQUEST_TRANSITION`; this prevents concurrent double actions.

- [ ] **Step 4: Implement message pagination and sender projection**

Derive `senderUserId` from the session, trim body, reject 0 or more than 2,000 characters, keep closed threads readable, and reject sends to completed/cancelled threads.

- [ ] **Step 5: Run all requester/helper checks**

Run: `pnpm --filter api test && pnpm --filter api typecheck && pnpm --filter api build`
Expected: all tests pass and compilation exits 0.

- [ ] **Step 6: Commit**

```bash
git add apps/api/src/modules/requests apps/api/tests/requests.test.ts
git commit -m "feat: implement request actions and messages"
```

### Task 7: Verify Requester/Helper Contract Coverage

**Files:**
- Create: `apps/api/tests/contract-inventory.test.ts`
- Modify: `api-contracts/requester-helper-mvp-v1.md`

**Interfaces:**
- Produces: a route inventory assertion that fails when a documented endpoint is absent.

- [ ] **Step 1: Write a failing inventory test listing all 16 requester/helper endpoints**

Use `app.printRoutes()` and assert every exact method/path pair from section 16 appears. Also assert `/health` remains database-independent.

- [ ] **Step 2: Run the inventory test**

Run: `pnpm --filter api test -- contract-inventory.test.ts`

- [ ] **Step 3: Mark only verified endpoints as implemented in the contract inventory**

Do not change endpoint semantics or examples. Update the status column after the inventory and behavior suites are green.

- [ ] **Step 4: Run the full repository verification**

Run: `pnpm test && pnpm typecheck && pnpm --filter api build`

Run: `DATABASE_URL='postgresql://darori:darori_dev@localhost:5432/darori?schema=public' pnpm --filter api prisma:validate`
Expected: every command exits 0.

- [ ] **Step 5: Commit**

```bash
git add apps/api/tests/contract-inventory.test.ts api-contracts/requester-helper-mvp-v1.md
git commit -m "test: verify requester helper contract coverage"
```
