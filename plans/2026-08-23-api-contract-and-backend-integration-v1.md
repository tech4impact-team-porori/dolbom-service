# Darori API Contract and Backend Integration Plan

## Objective

Define and publish a stable, frontend-independent HTTP API contract, then implement the missing recipient and request backend capabilities so a teammate can connect an unknown web frontend without direct database access. The resulting integration must preserve the approved Darori role, assignment, request-lifecycle, privacy, and session rules while keeping PostgreSQL behind the Fastify API.

## Current State

- The repository already follows the intended single-API, single-database architecture, and explicitly anticipates a separate admin frontend consuming the same API and database (`README.md:1-18`).
- Fastify currently registers cookie support, credentialed CORS, centralized error handling, health routes, and authentication routes (`apps/api/src/app.ts:19-73`).
- Login, session restoration, and logout already exist; web sessions use an HttpOnly cookie and native sessions use a bearer token (`apps/api/src/modules/auth/auth-routes.ts:28-88`).
- Authentication middleware derives the actor and role from the stored session and provides reusable role guards (`apps/api/src/plugins/auth.ts:20-62`).
- The PostgreSQL schema already models users, helper/requester profiles, care recipients, assignments, requests, messages, activity records, and settlements (`apps/api/prisma/schema.prisma:71-278`).
- Requester accounts and care recipients are separate entities, and requests reference both the requester and recipient (`apps/api/prisma/schema.prisma:142-160`, `apps/api/prisma/schema.prisma:178-206`).
- Shared Zod contracts currently cover auth, public users, roles, request states, care types, and the standard error response (`packages/contracts/src/index.ts:1-94`).
- Recipient and request modules are placeholders rather than functional endpoints (`apps/api/src/modules/recipients/index.ts:1`, `apps/api/src/modules/requests/index.ts:1`).
- Phase 1 documentation explicitly states that recipient and request APIs remain for the next phase (`README.md:83-109`).

## Assumptions

- The teammate's frontend code and framework are not currently available, so the contract must be ordinary HTTPS and JSON rather than framework-specific types.
- The frontend will authenticate as a web client using the existing HttpOnly session cookie and credentialed requests.
- PostgreSQL and Prisma remain the canonical persistence layer; the frontend will never receive database credentials or query the database directly.
- Existing unversioned auth paths remain stable for this phase. Contract releases will use documented semantic revisions, and a URL version will be introduced only when a genuinely breaking API generation is required.
- The first integration milestone covers authentication, recipient visibility, request listing/detail/creation, and source-approved request actions. Messages, activity verification, photos, and settlements follow only when the frontend screen inventory requires them.
- Cancellation transitions are not frozen until the product owner confirms which pre-completion states may be cancelled; the contract must not invent this rule.

## Contract Rules to Freeze

| Concern | Rule |
| --- | --- |
| Database access | Only Fastify and Prisma access PostgreSQL; no browser-visible database URL or credentials. |
| Identity | User ID, role, requester ID, helper ID, and actor identity come from the authenticated session whenever derivable. |
| Web authentication | The browser uses the existing HttpOnly cookie and sends credentials on every authenticated request. |
| Native authentication | Native clients may continue using the existing opaque bearer token transport. |
| Roles | Public role values remain exactly `ADMIN`, `HELPER`, and `REQUESTER`. |
| Request states | Public request values remain exactly `REQUESTED`, `PROPOSED`, `CONFIRMED`, `COMPLETED`, and `CANCELLED`. |
| Assignment | Assignment is represented by `helperId`; no `ASSIGNED` request state is introduced. |
| Status changes | Clients never patch status directly; each approved transition has a named action endpoint and server-side authorization. |
| Visibility | Admins see all permitted records, requesters see records for recipients they manage, and helpers see only assigned records. |
| Validation | Request and response bodies are validated against shared Zod schemas at the API boundary. |
| Errors | Every failure uses the existing error envelope and documented error codes. |
| Dates | API timestamps use RFC 3339 UTC strings; clients localize for Asia/Seoul presentation. |
| Money | Monetary values, when introduced, are integer Korean won amounts. |
| IDs | Public entity IDs remain UUID strings and are treated as opaque by clients. |
| Lists | Collection responses use a consistent items envelope with bounded limit and cursor pagination fields. |
| Sensitive fields | Password hashes, session hashes, private phone numbers, detailed addresses, and care notes are excluded unless a specific authorized workflow requires them. |
| Compatibility | Additive optional fields are allowed; removed fields, renamed fields, changed meanings, or narrowed enum values require a reviewed contract revision. |

## Proposed Core Endpoint Scope

| Endpoint responsibility | Authorized behavior |
| --- | --- |
| Health | Remains public and database-independent. |
| Login, current user, logout | Preserve existing behavior and payloads. |
| Recipient collection and detail | Requesters receive only recipients they manage, helpers receive only assigned recipients needed for their work, and admins may receive all. |
| Recipient creation and update | Requesters may manage their own recipients; admins may act operationally with explicit audit context. |
| Request collection and detail | Results are automatically filtered by authenticated role; clients cannot choose another user's scope. |
| Request creation | A requester creates for an owned recipient; the server assigns the recipient's active helper when one exists. |
| Time proposal | Only the assigned active helper may propose, and exact-time requests reject alternate proposals. |
| Confirmation | Only the owning requester or an admin may confirm a valid proposal. |
| Completion | Only the assigned active helper or an admin may complete a confirmed request. |
| Cancellation | Allowed actors and source states remain a product-review gate before publication. |
| Request messages | When added, only the owning requester, assigned helper, and admin may read or send messages. |

## Implementation Plan

- [ ] Inventory each frontend screen's reads, writes, loading, empty, and error states in a screen-to-endpoint matrix; confirm that no screen expects direct database access.

- [ ] Record approved decisions for cancellation states, recipient editors, admin-created requests, default sorting, and helper-visible address fields in a contract decision log.

- [ ] Publish the reviewed HTTP specification under `docs/api/`, covering auth, recipients, requests, permissions, fields, transitions, pagination, errors, and compatibility policy.

- [ ] Split `packages/contracts` into common, auth, recipient, request, and pagination schemas while preserving the public export and existing enums (`packages/contracts/src/index.ts:3-34`).

- [ ] Add contract tests for payloads, actor-field rejection, enums, pagination, sensitive-field exclusion, and errors, plus a check that detects specification drift.

- [ ] Build recipient repository and service boundaries under `apps/api/src/modules/recipients/`, enforcing ownership, helper assignment scope, regions, profiles, and safe projections.

- [ ] Build request repository and service boundaries under `apps/api/src/modules/requests/`, enforcing assignment routing, role scope, ownership, active helpers, exact time, and transitions.

- [ ] Register recipient and request routes in `apps/api/src/app.ts:19-73`, using shared auth guards, Zod validation, error envelopes, pagination, and response projections.

- [ ] Test seeded role flows from `README.md:62-72`, including scoped visibility, denials, transitions, exact-time behavior, disabled sessions, safe fields, and browser cookies.

- [ ] Prepare a frontend handoff with base URL, origin rules, cookie behavior, specification, demo accounts, glossary, transitions, errors, and reproducible scenarios—never DB credentials.

- [ ] Add approved local and staging origins through `WEB_ORIGIN` (`apps/api/src/config.ts:9-39`), require secure production cookies, and choose a same-site host or API proxy.

- [ ] Freeze a contract revision only after product approves lifecycle rules, backend approves authorization/privacy, and frontend confirms required fields and errors.

- [ ] Integrate vertically once code arrives: auth/current user, request reads, recipient/request writes, then actions; require backend and browser tests for each slice.

- [ ] Deploy staging PostgreSQL and Fastify after local checks, apply migrations, create staging-only accounts, monitor health, and verify the real frontend before production.

## Verification Criteria

- The teammate can build the login and session-restoration flow using only the published HTTP specification and base URL.
- The published contract documents every available endpoint, authentication requirement, role permission, request/response field, enum, pagination rule, error code, and transition rule.
- Contract drift validation passes in continuous integration.
- A browser never receives `DATABASE_URL`, Prisma access, password hashes, session hashes, or a server-only credential.
- Requesters cannot read or mutate another requester's recipients or requests.
- Helpers cannot read unassigned recipients or requests and cannot perform operational actions unless their helper status is active.
- Admin access uses the same API and database without duplicating domain logic.
- Exact-time requests reject alternate helper proposals.
- Invalid request transitions return a conflict response and leave persisted state unchanged.
- Collection endpoints enforce bounded pagination and deterministic ordering.
- Existing login, current-user, logout, disabled-user, and session-revocation tests remain green.
- Recipient and request integration tests cover each role's success and denial paths.
- A browser cookie test proves login, page reload restoration, authorized data loading, logout, and subsequent unauthorized rejection.
- Local and staging CORS allow only explicitly configured frontend origins.
- The teammate signs off on the frozen contract revision before frontend integration begins.

## Potential Risks and Mitigations

1. **The completed frontend expects fields or workflows that conflict with the approved domain model.**
   Mitigation: Require a screen-to-endpoint inventory and product review before adding fields or transitions; preserve source behavior rather than adapting the database to mock UI assumptions.

2. **Contract documentation and runtime validation diverge.**
   Mitigation: Keep Zod schemas as the executable boundary source, generate or validate the language-neutral specification from them, and enforce a drift check in continuous integration.

3. **The frontend attempts direct database access for convenience.**
   Mitigation: Supply only the API base URL and public contract, never database credentials, and ensure every required frontend operation has an authorized endpoint.

4. **Cookie authentication fails after separate frontend and API deployment.**
   Mitigation: Prefer same-site subdomains or a frontend API proxy, use HTTPS and secure cookies, configure credentialed CORS explicitly, and validate the exact staging topology in a real browser.

5. **Role filters are implemented only in route handlers and leak data through later endpoints.**
   Mitigation: Centralize authorization and scoped queries in service/repository boundaries and test negative cross-role access for every resource operation.

6. **The team freezes endpoints before unresolved lifecycle decisions are answered.**
   Mitigation: Make cancellation behavior and other listed product decisions hard review gates; mark affected operations unavailable rather than inventing semantics.

7. **The first integration sprint becomes too broad.**
   Mitigation: Limit the first slice to authentication and role-filtered request reading, then add writes and transitions only after the read path is stable.

## Alternative Approaches

1. **OpenAPI-first with generated server and client code:** Strong language-neutral contract and client generation, but generated Fastify layers may conflict with the intentionally small existing architecture and create unnecessary indirection. Recommended only if the teammate needs generated clients in a non-TypeScript stack.

2. **Shared TypeScript package only:** Fastest for a TypeScript frontend and already supported by `packages/contracts`, but unsuitable as the sole handoff when the teammate's framework is unknown. Use it internally while also publishing a language-neutral specification.

3. **GraphQL:** Flexible for an unknown frontend's data selection, but adds schema, resolver, caching, authorization, and tooling complexity that is not justified for the expected scale or current repository. Not recommended.

4. **Direct Supabase or PostgreSQL access from the frontend:** Reduces initial API work but violates the approved single-backend authorization boundary, exposes persistence details, and makes role/privacy rules harder to enforce consistently. Not recommended.

## Recommended Sequence

Contract discovery and unresolved product decisions come first. The team then publishes and reviews the executable Zod contracts plus a language-neutral API specification. Backend work proceeds test-first through authentication preservation, role-filtered request reads, recipient/request writes, and approved transitions. Frontend integration begins only after contract sign-off and proceeds one vertical slice at a time, followed by staging validation under the real cookie and CORS topology.
