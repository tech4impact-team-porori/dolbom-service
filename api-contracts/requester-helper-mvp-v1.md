# Darori Requester/Helper MVP API Contract

**Contract version:** 1.0.0-draft  
**Audience:** requester/helper frontend and shared backend teams  
**Product authority:** `docs/srcdoc.pdf`, followed by explicitly approved MVP decisions in this document  
**API style:** HTTPS JSON over the shared Fastify backend

## 1. Contract Status

This document is the frontend integration target for the requester/helper MVP. It is complete enough for the frontend team to build typed clients, mocks, loading states, error states, and role-specific screens.

The following endpoints already exist in the backend:

- `GET /health`
- `POST /auth/login`
- `GET /auth/me`
- `POST /auth/logout`

Recipient, request, action, and message endpoints are specified here but are not implemented yet. Until the backend reports that a route is available, the frontend must use mocks based on this contract rather than assume the route is deployed.

The frontend must never connect directly to PostgreSQL or receive database credentials.

## 2. Base URL and Transport

Local API base URL:

```text
http://localhost:4000
```

Each deployed environment supplies its own base URL through frontend environment configuration. Endpoint paths in this document are appended directly to that base URL.

All JSON requests use:

```http
Content-Type: application/json
Accept: application/json
```

### 2.1 Web authentication

The web frontend uses the server-set `darori_session` HttpOnly cookie. Every authenticated request must include credentials.

```ts
fetch(`${API_URL}/auth/me`, {
  credentials: "include"
});
```

Frontend JavaScript cannot and must not read the session cookie.

### 2.2 Native authentication

Native clients send this header during login:

```http
X-Darori-Platform: native
```

The login response then includes an opaque `sessionToken`. Native clients store it in secure device storage and send:

```http
Authorization: Bearer <sessionToken>
```

## 3. Domain and Authorization Rules

### 3.1 Roles

Public roles are exactly:

- `REQUESTER`
- `HELPER`
- `ADMIN`

This contract exposes requester/helper operations only. If `/auth/me` returns `ADMIN`, the requester/helper frontend displays the separate-admin message and does not expose requester or helper screens.

### 3.2 Requester, recipient, and helper

- A requester is the authenticated account that submits care requests.
- A recipient is the person receiving care.
- For the MVP, one requester account manages exactly one recipient.
- A recipient has at most one active helper assignment.
- The requester never selects or submits a helper ID.
- The backend derives the recipient and active helper assignment when a request is created.
- A helper may see only actively assigned recipients and requests.
- Only a helper whose status is `ACTIVE` may accept, propose a time, complete work, or send operational messages.

### 3.3 Request lifecycle

```text
REQUESTED --helper accepts requested time--> CONFIRMED
REQUESTED --helper proposes another time--> PROPOSED
PROPOSED  --requester confirms proposal---> CONFIRMED
REQUESTED --requester cancels-------------> CANCELLED
CONFIRMED --helper completes--------------> COMPLETED
```

Rules:

- `exactTimeRequired: true` prevents an alternate-time proposal.
- Requesters may cancel only while a request is `REQUESTED`.
- Helpers cannot cancel requests.
- Clients cannot write `status` directly.
- Every transition uses a named action endpoint.
- Invalid transitions return `409 CONFLICT` without changing persisted state.

## 4. Common Conventions

### 4.1 IDs and dates

- Public entity IDs are opaque UUID strings.
- Timestamps are RFC 3339 UTC strings, for example `2026-09-01T05:00:00Z`.
- Frontends localize timestamps for display in Asia/Seoul.
- Clients must not derive meaning from an ID or timestamp string.

### 4.2 Null and omitted fields

- Response fields documented as nullable are returned as `null` when unavailable.
- Response fields are not silently omitted unless explicitly marked optional.
- Request bodies reject undocumented fields.
- Server-owned fields such as user IDs, role, helper ID, status, and timestamps are never accepted from clients.

### 4.3 Pagination

Collection endpoints use cursor pagination.

Query parameters:

| Parameter | Type | Rule |
| --- | --- | --- |
| `limit` | integer | Optional; default `20`; minimum `1`; maximum `50` |
| `cursor` | string | Optional opaque cursor returned by the preceding response |

Collection response:

```json
{
  "items": [],
  "pageInfo": {
    "nextCursor": null,
    "hasMore": false
  }
}
```

`nextCursor` is `null` when no later page exists. Clients must not construct or decode cursors.

### 4.4 Error envelope

Every non-2xx JSON response uses:

```json
{
  "error": {
    "code": "CONFLICT",
    "reason": "INVALID_REQUEST_TRANSITION",
    "message": "This request action is not available in its current state."
  }
}
```

`reason` is optional and appears only when a stable business reason applies. Existing authentication errors therefore remain compatible with the current backend.

Stable error codes:

| Code | Typical HTTP status | Meaning |
| --- | ---: | --- |
| `VALIDATION_ERROR` | 400 | Request path, query, or body is invalid |
| `INVALID_CREDENTIALS` | 401 | Email or password is incorrect |
| `UNAUTHENTICATED` | 401 | Session is missing, invalid, expired, or revoked |
| `FORBIDDEN` | 403 | Authenticated user role or status cannot perform the operation |
| `USER_DISABLED` | 403 | User account is disabled |
| `NOT_FOUND` | 404 | Resource does not exist or is outside the authenticated user's scope |
| `CONFLICT` | 409 | Current domain state prevents the operation |
| `INTERNAL_ERROR` | 500 | Unexpected server failure |

Stable business reasons:

| Reason | Used when |
| --- | --- |
| `NO_MANAGED_RECIPIENT` | Requester has no provisioned recipient |
| `NO_ACTIVE_HELPER_ASSIGNMENT` | Recipient has no active helper assignment |
| `HELPER_NOT_ACTIVE` | Helper account is authenticated but not operationally active |
| `INVALID_REQUEST_TRANSITION` | Action is incompatible with the current request status |
| `EXACT_TIME_CHANGE_FORBIDDEN` | Helper proposes another time for an exact-time request |
| `MESSAGE_THREAD_CLOSED` | User attempts to send after completion or cancellation |

Frontend behavior must branch on `code` and `reason`, never on the English `message` text.

## 5. Enumerations

### 5.1 Helper status

| API value | Meaning |
| --- | --- |
| `APPLIED` | Application received |
| `EDUCATED` | Required education completed |
| `ACTIVE` | Approved for operational work |
| `INACTIVE` | Not currently permitted to perform work |

### 5.2 Recipient type

- `CHILD`
- `ELDERLY`

### 5.3 Request care type

The request-creation UI exposes the five choices specified by the product PDF.

| API value | Korean UI label |
| --- | --- |
| `HOSPITAL_RIDE` | 병원·이동 라이딩 |
| `COMPANIONSHIP` | 동행 |
| `HOME_HELP` | 집안일 도움 |
| `MEAL_SUPPORT` | 식사 지원 |
| `OTHER` | 기타 |

### 5.4 Request status

| API value | Korean UI label |
| --- | --- |
| `REQUESTED` | 접수됨 |
| `PROPOSED` | 시간 제안 |
| `CONFIRMED` | 확정 |
| `COMPLETED` | 완료 |
| `CANCELLED` | 취소 |

### 5.5 Available action

- `ACCEPT`
- `PROPOSE_TIME`
- `CONFIRM_TIME`
- `CANCEL`
- `COMPLETE`
- `SEND_MESSAGE`

`availableActions` is calculated by the backend for the authenticated user. It helps the frontend render controls, but it does not replace server authorization.

## 6. Shared Response Objects

### 6.1 PublicUser

```json
{
  "id": "00000000-0000-4000-8000-000000000002",
  "email": "helper@example.com",
  "name": "김도움",
  "role": "HELPER"
}
```

Fields:

| Field | Type | Nullable |
| --- | --- | --- |
| `id` | UUID string | No |
| `email` | normalized email string | No |
| `name` | string | No |
| `role` | role enum | No |

Passwords, password hashes, phone numbers, and session records are not part of `PublicUser`.

### 6.2 MeResponse

Helper example:

```json
{
  "user": {
    "id": "00000000-0000-4000-8000-000000000002",
    "email": "helper@example.com",
    "name": "김도움",
    "role": "HELPER"
  },
  "helper": {
    "status": "ACTIVE"
  }
}
```

Requester example:

```json
{
  "user": {
    "id": "00000000-0000-4000-8000-000000000003",
    "email": "requester@example.com",
    "name": "보호자",
    "role": "REQUESTER"
  }
}
```

`helper` is optional and appears only for helper accounts.

### 6.3 RecipientSummary

```json
{
  "id": "00000000-0000-4000-8000-000000000101",
  "name": "김아이",
  "type": "CHILD",
  "region": "청도읍"
}
```

### 6.4 RecipientDetail

```json
{
  "id": "00000000-0000-4000-8000-000000000101",
  "name": "김아이",
  "type": "CHILD",
  "region": "청도읍",
  "address": "경상북도 청도군 청도읍 예시로 1",
  "contactPhone": "010-0000-0000",
  "careNeeds": "등하원 동행 시 천천히 걸어야 합니다."
}
```

`address`, `contactPhone`, and `careNeeds` are nullable. Helpers receive them only while actively assigned to the recipient. This supports the PDF's assigned-recipient screen without exposing unrelated recipient information.

### 6.5 HelperSummary

```json
{
  "id": "00000000-0000-4000-8000-000000000002",
  "name": "김도움",
  "status": "ACTIVE"
}
```

### 6.6 RequestListItem

```json
{
  "id": "00000000-0000-4000-8000-000000000401",
  "careType": "COMPANIONSHIP",
  "status": "REQUESTED",
  "requestedFor": "2026-09-01T05:00:00Z",
  "confirmedFor": null,
  "recipient": {
    "id": "00000000-0000-4000-8000-000000000101",
    "name": "김아이",
    "type": "CHILD",
    "region": "청도읍"
  },
  "helper": {
    "id": "00000000-0000-4000-8000-000000000002",
    "name": "김도움",
    "status": "ACTIVE"
  },
  "availableActions": ["CANCEL", "SEND_MESSAGE"]
}
```

### 6.7 RequestDetail

```json
{
  "id": "00000000-0000-4000-8000-000000000401",
  "careType": "COMPANIONSHIP",
  "status": "PROPOSED",
  "requestedFor": "2026-09-01T05:00:00Z",
  "exactTimeRequired": false,
  "proposedFor": "2026-09-01T06:00:00Z",
  "confirmedFor": null,
  "notes": "병원 진료 후 귀가 동행이 필요합니다.",
  "cancelledAt": null,
  "completedAt": null,
  "createdAt": "2026-08-23T10:00:00Z",
  "updatedAt": "2026-08-23T10:05:00Z",
  "recipient": {
    "id": "00000000-0000-4000-8000-000000000101",
    "name": "김아이",
    "type": "CHILD",
    "region": "청도읍"
  },
  "helper": {
    "id": "00000000-0000-4000-8000-000000000002",
    "name": "김도움",
    "status": "ACTIVE"
  },
  "availableActions": ["CONFIRM_TIME", "SEND_MESSAGE"]
}
```

`helper` is nullable for historical or exceptional records. New requests created through this contract require an active assignment and therefore return a helper.

### 6.8 RequestMessage

```json
{
  "id": "10000000-0000-4000-8000-000000000001",
  "body": "오후 2시에 방문하겠습니다.",
  "createdAt": "2026-08-23T10:10:00Z",
  "sender": {
    "id": "00000000-0000-4000-8000-000000000002",
    "name": "김도움",
    "role": "HELPER"
  }
}
```

## 7. Endpoint Reference

## 7.1 Health

### `GET /health`

Public database-independent availability check.

Success: `200 OK`

```json
{
  "status": "ok"
}
```

## 7.2 Authentication

### `POST /auth/login`

Authenticates a requester, helper, or admin.

Request body:

```json
{
  "email": "helper@example.com",
  "password": "user-password"
}
```

Validation:

- `email`: required, trimmed, lowercased, valid email, maximum 320 characters
- `password`: required, 1 to 200 characters

Web success: `200 OK`, returns `MeResponse` and sets the HttpOnly session cookie.

Native success: `200 OK`, returns `MeResponse` plus:

```json
{
  "sessionToken": "opaque-session-token"
}
```

Failures:

- `400 VALIDATION_ERROR`
- `401 INVALID_CREDENTIALS`
- `403 USER_DISABLED`

### `GET /auth/me`

Restores the authenticated identity.

Authentication: required  
Request body: none  
Success: `200 OK` with `MeResponse`

Failures:

- `401 UNAUTHENTICATED`
- `403 USER_DISABLED`

### `POST /auth/logout`

Revokes the current session and clears the web cookie.

Authentication: required  
Request body: none  
Success: `204 No Content`

After success, the frontend clears its local authenticated state and routes to login.

## 7.3 Recipients

Recipient endpoints are read-only in this contract. Recipient provisioning, editing, deletion, and helper assignment belong to the admin contract.

### `GET /recipients`

Returns recipients visible to the authenticated role.

Authentication: requester or helper

Role behavior:

- Requester: returns zero or one managed recipient.
- Helper: returns actively assigned recipients only.

Query parameters: `limit`, `cursor`

Success: `200 OK`

```json
{
  "items": [
    {
      "id": "00000000-0000-4000-8000-000000000101",
      "name": "김아이",
      "type": "CHILD",
      "region": "청도읍"
    }
  ],
  "pageInfo": {
    "nextCursor": null,
    "hasMore": false
  }
}
```

### `GET /recipients/:recipientId`

Returns an authorized `RecipientDetail`.

Authentication: requester or helper  
Success: `200 OK`

Authorization:

- A requester may read only their managed recipient.
- A helper may read only a currently assigned recipient.
- Unknown and unauthorized IDs both return `404 NOT_FOUND` to prevent record discovery.

## 7.4 Requests

### `GET /requests`

Returns requests within the authenticated user's server-derived scope.

Authentication: requester or helper

Role behavior:

- Requester: returns only requests created by the authenticated requester.
- Helper: returns only requests assigned to the authenticated helper.

Query parameters:

| Parameter | Type | Rule |
| --- | --- | --- |
| `status` | request status | Optional single-status filter |
| `limit` | integer | Default `20`, maximum `50` |
| `cursor` | string | Optional opaque cursor |

Ordering: `requestedFor` descending, then `id` descending for deterministic ties.

Success: `200 OK` with paginated `RequestListItem` objects.

### `POST /requests`

Creates a new request from the PDF's requester form.

Authentication: requester only

Request body:

```json
{
  "careType": "COMPANIONSHIP",
  "requestedFor": "2026-09-01T05:00:00Z",
  "exactTimeRequired": false,
  "notes": "병원 진료 후 귀가 동행이 필요합니다."
}
```

Validation:

- `careType`: one of the five public request care types
- `requestedFor`: required future RFC 3339 timestamp
- `exactTimeRequired`: required boolean
- `notes`: nullable string, trimmed, maximum 2,000 characters
- `recipientId`: not accepted; derived from the authenticated requester
- `helperId`: not accepted; derived from the active recipient assignment
- `status`: not accepted; server creates `REQUESTED`

Success: `201 Created` with `RequestDetail`.

Conflict failures:

- `409 CONFLICT`, reason `NO_MANAGED_RECIPIENT`
- `409 CONFLICT`, reason `NO_ACTIVE_HELPER_ASSIGNMENT`

No record is created when a conflict occurs.

### `GET /requests/:requestId`

Returns `RequestDetail` for an owning requester or assigned helper.

Authentication: requester or helper  
Success: `200 OK`  
Unknown or unauthorized request: `404 NOT_FOUND`

The response includes `availableActions`, allowing the frontend to render the PDF's accept, propose, confirm, cancel, message, and complete controls.

### `POST /requests/:requestId/accept`

Accepts the originally requested time.

Authentication: active assigned helper  
Request body: none  
Required status: `REQUESTED`  
Transition: `REQUESTED -> CONFIRMED`  
Server update: `confirmedFor = requestedFor`  
Success: `200 OK` with updated `RequestDetail`

Failures:

- `403 FORBIDDEN`, reason `HELPER_NOT_ACTIVE`
- `404 NOT_FOUND` for unknown or unassigned requests
- `409 CONFLICT`, reason `INVALID_REQUEST_TRANSITION`

After success, the frontend may navigate to the activity-verification screen described by the PDF. GPS activity APIs are outside this MVP contract; until they are implemented, the manual-completion action remains available.

### `POST /requests/:requestId/propose-time`

Proposes a different visit time.

Authentication: active assigned helper  
Required status: `REQUESTED`  
Transition: `REQUESTED -> PROPOSED`

Request body:

```json
{
  "proposedFor": "2026-09-01T06:00:00Z"
}
```

Validation:

- `proposedFor`: required future RFC 3339 timestamp
- Request must have `exactTimeRequired: false`

Success: `200 OK` with updated `RequestDetail`.

Failures:

- `403 FORBIDDEN`, reason `HELPER_NOT_ACTIVE`
- `404 NOT_FOUND`
- `409 CONFLICT`, reason `INVALID_REQUEST_TRANSITION`
- `409 CONFLICT`, reason `EXACT_TIME_CHANGE_FORBIDDEN`

### `POST /requests/:requestId/confirm-time`

Confirms the assigned helper's proposed time.

Authentication: owning requester  
Request body: none  
Required status: `PROPOSED`  
Transition: `PROPOSED -> CONFIRMED`  
Server update: `confirmedFor = proposedFor`  
Success: `200 OK` with updated `RequestDetail`

Failures:

- `404 NOT_FOUND`
- `409 CONFLICT`, reason `INVALID_REQUEST_TRANSITION`

### `POST /requests/:requestId/cancel`

Cancels a newly requested request. This matches the requester-detail PDF mockup, which shows cancellation while the request is `REQUESTED`.

Authentication: owning requester  
Request body: none  
Required status: `REQUESTED`  
Transition: `REQUESTED -> CANCELLED`  
Server update: sets `cancelledAt`  
Success: `200 OK` with updated `RequestDetail`

No cancellation reason is required because the PDF specifies a confirmation dialog but no reason field.

Failures:

- `404 NOT_FOUND`
- `409 CONFLICT`, reason `INVALID_REQUEST_TRANSITION`

### `POST /requests/:requestId/complete`

Manually completes confirmed care. This preserves the PDF's manual-completion fallback when GPS is unavailable.

Authentication: active assigned helper  
Request body: none  
Required status: `CONFIRMED`  
Transition: `CONFIRMED -> COMPLETED`  
Server update: sets `completedAt`  
Success: `200 OK` with updated `RequestDetail`

Failures:

- `403 FORBIDDEN`, reason `HELPER_NOT_ACTIVE`
- `404 NOT_FOUND`
- `409 CONFLICT`, reason `INVALID_REQUEST_TRANSITION`

## 7.5 Request Messages

Messages exist inside a request and are visible only to its owning requester and assigned helper.

### `GET /requests/:requestId/messages`

Authentication: owning requester or assigned helper

Query parameters: `limit`, `cursor`

Ordering: `createdAt` ascending, then `id` ascending for deterministic ties.

Success: `200 OK`

```json
{
  "items": [
    {
      "id": "10000000-0000-4000-8000-000000000001",
      "body": "오후 2시에 방문하겠습니다.",
      "createdAt": "2026-08-23T10:10:00Z",
      "sender": {
        "id": "00000000-0000-4000-8000-000000000002",
        "name": "김도움",
        "role": "HELPER"
      }
    }
  ],
  "pageInfo": {
    "nextCursor": null,
    "hasMore": false
  }
}
```

Unknown or unauthorized request: `404 NOT_FOUND`.

Completed and cancelled conversations remain readable.

### `POST /requests/:requestId/messages`

Sends a plain-text message as the authenticated user.

Authentication: owning requester or active assigned helper

Request body:

```json
{
  "body": "도착하시면 연락 부탁드립니다."
}
```

Validation:

- `body`: required, trimmed, 1 to 2,000 characters
- `senderUserId`: not accepted; derived from the session

Success: `201 Created` with `RequestMessage`.

Failures:

- `403 FORBIDDEN`, reason `HELPER_NOT_ACTIVE`, when a non-active helper sends
- `404 NOT_FOUND`
- `409 CONFLICT`, reason `MESSAGE_THREAD_CLOSED`, after completion or cancellation

## 8. Action Availability Matrix

### 8.1 Requester

| Status | Available actions |
| --- | --- |
| `REQUESTED` | `CANCEL`, `SEND_MESSAGE` |
| `PROPOSED` | `CONFIRM_TIME`, `SEND_MESSAGE` |
| `CONFIRMED` | `SEND_MESSAGE` |
| `COMPLETED` | none; messages remain readable |
| `CANCELLED` | none; messages remain readable |

### 8.2 Active assigned helper

| Status | Available actions |
| --- | --- |
| `REQUESTED`, flexible time | `ACCEPT`, `PROPOSE_TIME`, `SEND_MESSAGE` |
| `REQUESTED`, exact time | `ACCEPT`, `SEND_MESSAGE` |
| `PROPOSED` | `SEND_MESSAGE` |
| `CONFIRMED` | `COMPLETE`, `SEND_MESSAGE` |
| `COMPLETED` | none; messages remain readable |
| `CANCELLED` | none; messages remain readable |

Non-active helpers receive no operational actions.

## 9. HTTP Status Summary

| Situation | Status |
| --- | ---: |
| Successful read/action | `200` |
| Resource created | `201` |
| Successful logout | `204` |
| Invalid input | `400` |
| Missing/invalid session or credentials | `401` |
| Role, disabled account, or inactive-helper denial | `403` |
| Missing or unauthorized scoped resource | `404` |
| Invalid domain state | `409` |
| Unexpected server failure | `500` |

## 10. Frontend Screen Mapping

| PDF screen | Required calls |
| --- | --- |
| Shared login | `POST /auth/login` |
| App startup | `GET /auth/me` |
| Logout | `POST /auth/logout` |
| Requester: My Requests | `GET /requests` |
| Requester: New Request | `POST /requests` |
| Requester: Request Detail | `GET /requests/:id`, message endpoints, confirm-time, cancel |
| Helper: Request List | `GET /requests` |
| Helper: Request Detail | `GET /requests/:id`, message endpoints, accept, propose-time, complete |
| Helper: Assigned Recipients | `GET /recipients` |
| Helper: Recipient Detail | `GET /recipients/:id` |

The frontend should refetch or replace cached `RequestDetail` with every action response. It must not optimistically invent a status transition.

## 11. Recommended Frontend Integration Order

1. Implement a single API client with the environment base URL and `credentials: "include"` on web.
2. Integrate login, `/auth/me`, logout, and role routing.
3. Integrate requester/helper request lists.
4. Integrate request detail and server-provided `availableActions`.
5. Integrate request creation.
6. Integrate accept, proposal, confirmation, cancellation, and completion actions.
7. Integrate messages.
8. Integrate the helper's assigned-recipient views.
9. Run the complete flow against staging with the real frontend origin and cookie topology.

## 12. CORS and Cookie Requirements

- The backend allows only configured frontend origins.
- Web requests use `credentials: "include"`.
- Production requires HTTPS and secure cookies.
- Prefer same-site frontend/API hostnames or a frontend API proxy.
- A wildcard CORS origin is incompatible with credentialed requests and must not be used.
- Frontend and backend teams must test login, reload-based restoration, authorized loading, logout, and post-logout rejection in a real browser.

## 13. Compatibility Policy

- Adding an optional response field is backward-compatible.
- Adding an enum value requires frontend coordination because exhaustive clients may break.
- Removing or renaming fields, changing field meaning, narrowing accepted values, or changing transitions requires a new reviewed contract version.
- The backend implementation and published contract must be changed together.
- Frontends must ignore unknown response fields but must not send undocumented request fields.

## 14. Explicitly Out of Scope

The following PDF features are intentionally excluded from the requester/helper request MVP contract and require later contracts:

- Public helper application and onboarding
- Helper profile editing and service regions
- GPS activity start/end verification
- Activity logs, review, and resubmission
- Photo upload and storage
- Withdrawals and monthly settlement views
- Push notifications
- Admin dashboard operations
- Recipient creation/editing/deletion
- Helper-recipient assignment management
- Request editing or deletion
- Helper cancellation

## 15. Frontend Handoff Checklist

- Use the configured API base URL, never a database URL.
- Send web credentials on every authenticated request.
- Restore the session with `/auth/me` before role routing.
- Treat `401` as session loss and route to login.
- Use `code` and `reason` for error behavior.
- Render actions from `availableActions` while still handling `403` and `409` responses.
- Do not send user ID, recipient ID, helper ID, role, status, sender ID, or timestamps when the server derives them.
- Localize UTC timestamps for Asia/Seoul.
- Support all documented request statuses and care-type labels.
- Keep completed/cancelled conversations readable and disable message input.
- Do not assume a contract endpoint is deployed until the backend marks it available.

## 16. Endpoint Inventory

| Method | Path | Role | Implementation status |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Implemented |
| `POST` | `/auth/login` | Public | Implemented |
| `GET` | `/auth/me` | Authenticated | Implemented |
| `POST` | `/auth/logout` | Authenticated | Implemented |
| `GET` | `/recipients` | Requester/helper | Contracted; backend pending |
| `GET` | `/recipients/:recipientId` | Requester/helper | Contracted; backend pending |
| `GET` | `/requests` | Requester/helper | Contracted; backend pending |
| `POST` | `/requests` | Requester | Contracted; backend pending |
| `GET` | `/requests/:requestId` | Requester/helper | Contracted; backend pending |
| `POST` | `/requests/:requestId/accept` | Active assigned helper | Contracted; backend pending |
| `POST` | `/requests/:requestId/propose-time` | Active assigned helper | Contracted; backend pending |
| `POST` | `/requests/:requestId/confirm-time` | Owning requester | Contracted; backend pending |
| `POST` | `/requests/:requestId/cancel` | Owning requester | Contracted; backend pending |
| `POST` | `/requests/:requestId/complete` | Active assigned helper | Contracted; backend pending |
| `GET` | `/requests/:requestId/messages` | Owning requester/assigned helper | Contracted; backend pending |
| `POST` | `/requests/:requestId/messages` | Owning requester/active assigned helper | Contracted; backend pending |
