# DAROLI requester and care manager API

**Pilot revision:** 2026-12-13, supersedes the 1.0.0 draft

**Audience:** `dolbom-app` and `dolbom-service` developers

**API style:** HTTPS JSON over the shared Fastify backend

## 1. Contract Status

This is the implemented, PostgreSQL-backed pilot, not a claim about a deployed revision. The [Zod schemas](../packages/contracts/src/index.ts) and [visit routes](../apps/api/src/modules/requests/visit-routes.ts) define the wire format. Coordinate changes with the mobile web app; the original Expo client is a separate authentication prototype.

See the [admin contract](dolbom-manager-admin-mvp-v1.md) for phone intake, verification, callbacks, assignment, review and finance. A phone-only household needs **no login or app**. Neither frontend connects to PostgreSQL.

## 2. Base URL and Transport

Local API base URL:

```text
http://localhost:4000
```

Paths below are relative to Fastify. The mobile site calls `/api/auth/*`, `/api/recipients*` and `/api/requests*` on its own origin; Next rewrites those paths to `INTERNAL_API_URL` without `/api`. Use HTTPS outside local development. Responses use `Cache-Control: no-store`.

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

Frontend JavaScript cannot and must not read the session cookie. `COOKIE_SECURE=false` uses `SameSite=Lax` locally. HTTPS deployments use `COOKIE_SECURE=true` (`SameSite=None; Secure; Partitioned`). Web login never returns a bearer token.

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
- A requester may manage zero, one or multiple recipients. Each recipient has at most one designated contact and one active helper assignment.
- Requester access requires both the recipient's current link and the request's recorded requester to match. The first verified link picks up calls for that recipient without a requester, not another contact's visits. Unlinking revokes access; archived recipients are hidden.
- The requester never selects or submits a helper ID.
- The backend checks the selected recipient and resolves the active assignment. No regional broadcast or public listing.
- A manager sees a booking only if both the current assignment and that booking point to their helper profile. A helper **profile ID** is not necessarily the login user ID.
- Only a helper whose status is `ACTIVE` may accept, propose a time, complete work, or send operational messages.

### 3.3 Request lifecycle

```text
REQUESTED --helper accepts requested time--> CONFIRMED
REQUESTED --helper proposes another time--> PROPOSED
PROPOSED  --requester confirms proposal---> CONFIRMED
REQUESTED or PROPOSED --requester cancels--> CANCELLED
CONFIRMED --helper completes--------------> COMPLETED
COMPLETED --helper submits actual work---> PENDING_REVIEW (separate log)
```

Rules:

- `exactTimeRequired: true` prevents an alternate-time proposal.
- The owning contact may cancel before confirmation, including while considering a proposal. No cancellation after confirmation.
- For staff-entered calls only, the coordinator may record confirmation of the exact proposal or pre-confirmation cancellation after calling back. This never changes who owns the booking. A time mentioned in a message is not a confirmation.
- Assignment changes wait for cancellation or completion **and** an approved report. Unanswered requests also block switching.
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
- Do not send actor IDs, role, helper ID, status or server audit timestamps. The forms below accept only the listed inputs.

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
| `RECIPIENT_REQUIRED` | More than one recipient; ask which person needs care |
| `RECIPIENT_ARCHIVED` | Cannot book an archived recipient |
| `NO_ACTIVE_HELPER_ASSIGNMENT` | Recipient has no active helper assignment |
| `INTAKE_KEY_REUSED` | Same actor and retry key, different recipient or booking data |
| `HELPER_NOT_ACTIVE` | Helper account is authenticated but not operationally active |
| `INVALID_REQUEST_TRANSITION` | Action is incompatible with the current request status |
| `EXACT_TIME_CHANGE_FORBIDDEN` | Helper proposes another time for an exact-time request |
| `MESSAGE_THREAD_CLOSED` | Conversation is closed or has no eligible counterpart |
| `ACTIVITY_LOG_CHANGED` | Reload the latest report before editing |
| `ACTIVITY_LOG_NOT_EDITABLE` | Not completed, already submitted, approved or non-manual |

Branch on `code` and optional `reason`, never `message`. Display localized fallback text, not server diagnostics. An unexpected failure returns a generic `INTERNAL_ERROR`. See the admin contract for `CONTACT_CHANGED` and `LINK_CODE_INVALID`.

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

Both app and phone intake accept these six values (`BookingCareTypeSchema`):

| API value | Korean UI label |
| --- | --- |
| `HOSPITAL_RIDE` | 병원·이동 라이딩 |
| `COMPANIONSHIP` | 동행 |
| `HOME_HELP` | 집안일 도움 |
| `MEAL_SUPPORT` | 식사 지원 |
| `PICKUP` | 등하원 픽업 |
| `OTHER` | 기타 |

Also render `GENERAL`, `COMMUNITY` and `EMERGENCY` on older bookings. These are read-only booking labels, not new dispatch options. Actual activity types are a separate vocabulary (section 7.6).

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
- `WRITE_LOG`
- `VIEW_LOG`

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

### 6.6 RequestListItem (`VisitSummary`)

```json
{
  "id": "00000000-0000-4000-8000-000000000401",
  "source": "PHONE",
  "careType": "COMPANIONSHIP",
  "status": "REQUESTED",
  "requestedFor": "2026-09-01T05:00:00Z",
  "exactTimeRequired": false,
  "proposedFor": null,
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

`source` is `APP`, `PHONE` or `LEGACY` (unknown recorder). Linking later does not change it. Only helpers viewing completed visits get `logStatus` (null until the first save; otherwise `DRAFT`, `PENDING_REVIEW`, `REJECTED` or `APPROVED`).

### 6.7 RequestDetail (`VisitDetail`)

```json
{
  "id": "00000000-0000-4000-8000-000000000401",
  "source": "PHONE",
  "careType": "COMPANIONSHIP",
  "status": "PROPOSED",
  "requestedFor": "2026-09-01T05:00:00Z",
  "exactTimeRequired": false,
  "proposedFor": "2026-09-01T06:00:00Z",
  "confirmedFor": null,
  "notes": "병원 진료 후 귀가 동행이 필요합니다.",
  "cancelledAt": null,
  "completedAt": null,
  "approvedActivity": null,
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
  "availableActions": ["CANCEL", "CONFIRM_TIME", "SEND_MESSAGE"]
}
```

`helper` may be null on calls awaiting assignment or legacy records. App creation requires an active assignment. `notes` here are the original **booking** instructions, not report notes. `completedAt` is null for the household. `approvedActivity` is null except on a completed request with an approved report viewed by the designated contact. Its entire non-null shape is:

```json
{
  "startTime": "2026-09-01T06:00:00.000Z",
  "endTime": "2026-09-01T06:45:00.000Z",
  "activityType": "GENERAL"
}
```

Never return the report ID, status, text, location, participants, notes, review reason, images, GPS, verification or payment data to the household. Do not fetch the staff report and hide fields in the UI.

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

Recipient profile changes, archive/restore and assignments belong to the admin contract.

### `POST /recipients/link-code`

Requester only, no body or `{}`. Returns `200` with `{ "code": "003456789", "expiresAt": "2026-12-13T07:10:00.000Z" }`. Keep all nine digits as a string. A new code replaces the previous one. Show it **in person** to the coordinator who verifies the relationship and consumes it within ten minutes. Each recipient requires its own exchange. A code alone cannot link an account over the phone.

### `GET /recipients`

Returns recipients visible to the authenticated role.

Authentication: requester or helper

Role behavior:

- Requester: returns all currently linked recipients.
- Helper: returns actively assigned recipients only.

Query parameters: `limit`, `cursor`. Order: name then ID, ascending.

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

- A requester may read only their linked recipients.
- A helper may read only a currently assigned recipient.
- Unknown and unauthorized IDs both return `404 NOT_FOUND` to prevent record discovery.

## 7.4 Requests

### `GET /requests`

Returns requests within the authenticated user's server-derived scope.

Authentication: requester or helper

Role behavior:

- Requester: both app bookings and eligible phone bookings, including calls linked after intake.
- Helper: only bookings on the helper's current assignments. Past visits do not move to a new manager.

Query parameters:

| Parameter | Type | Rule |
| --- | --- | --- |
| `status` | request status | Optional single-status filter |
| `limit` | integer | Default `20`, maximum `50` |
| `cursor` | string | Optional opaque cursor |

Ordering: `requestedFor` descending, then `id` descending for deterministic ties.

Success: `200 OK` with paginated `RequestListItem` objects.

### `POST /requests`

Creates one dated request, not a recurring series.

Authentication: requester only

Header: `Idempotency-Key: <uuid>` is optional here but sent by the web form. Reuse that key for a retry of the same submission. The API keys it by the authenticated recorder and checks recipient, care type, time, exact-time flag and normalized notes. A match returns the same visit ID and current state (`201`); changing the payload conflicts. Without a key there is no retry guarantee. Phone intake via the admin endpoint **requires** the header.

Request body:

```json
{
  "recipientId": "00000000-0000-4000-8000-000000000101",
  "careType": "COMPANIONSHIP",
  "requestedFor": "2026-09-01T05:00:00Z",
  "exactTimeRequired": false,
  "notes": "병원 진료 후 귀가 동행이 필요합니다."
}
```

Validation:

- `careType`: one of the six new booking types
- `requestedFor`: required future RFC 3339 timestamp
- `exactTimeRequired`: required boolean
- `notes`: nullable string, trimmed, maximum 2,000 characters
- `recipientId`: UUID; may be omitted only for exactly one linked, non-archived recipient. An unrelated ID returns `404`.
- `helperId`: not accepted; derived from the active recipient assignment
- `status`: not accepted; server creates `REQUESTED`

Success: `201 Created` with `RequestDetail`.

Conflict failures:

- `409 CONFLICT`, reason `NO_MANAGED_RECIPIENT`
- `409 CONFLICT`, reason `RECIPIENT_REQUIRED`, `RECIPIENT_ARCHIVED` or `INTAKE_KEY_REUSED`
- `409 CONFLICT`, reason `NO_ACTIVE_HELPER_ASSIGNMENT`

No record is created when a conflict occurs.

### `GET /requests/:requestId`

Returns `RequestDetail` for an owning requester or assigned helper.

Authentication: requester or helper  
Success: `200 OK`  
Unknown or unauthorized request: `404 NOT_FOUND`

Use `availableActions` for controls, including manual reporting. The server checks the current state again on each write.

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

Acceptance fixes the time. It does not complete the visit or create a report.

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

Cancels an unconfirmed request, including one with a proposed time.

Authentication: owning requester  
Request body: none  
Required status: `REQUESTED` or `PROPOSED`

Transition: `REQUESTED | PROPOSED -> CANCELLED`. The server records the cancellation time and actor.

Success: `200 OK` with updated `RequestDetail`

Confirm in the UI. Do not send a reason, penalty or arbitrary status.

Failures:

- `404 NOT_FOUND`
- `409 CONFLICT`, reason `INVALID_REQUEST_TRANSITION`

### `POST /requests/:requestId/complete`

Manually completes confirmed care once and records manual verification. Open the report workspace after success; this operation is neither report approval nor settlement.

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

Messages belong to one request and are visible only to its owning requester and assigned helper. No administrator conversation endpoint exists.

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

Completed and cancelled conversations remain readable only while the viewer still has access to the visit.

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
- `409 CONFLICT`, reason `MESSAGE_THREAD_CLOSED`, after completion or cancellation or without a linked contact and eligible assigned manager

## 7.6 Manual activity reports

Only the active assigned manager can use these routes, only after `COMPLETED`. Other roles receive `403`, out-of-scope IDs `404`, and unfinished visits `409 ACTIVITY_LOG_NOT_EDITABLE`.

| Method and path | Input | Success (`200`) |
| --- | --- | --- |
| `GET /requests/:requestId/activity-log` | None | `{ visit: VisitSummary, log: HelperActivityLog \| null }` |
| `POST /requests/:requestId/activity-log/draft` | Manual activity | `HelperActivityLog`, `DRAFT`; invisible to review |
| `POST /requests/:requestId/activity-log` | Manual activity with content | `HelperActivityLog`, `PENDING_REVIEW` |

Example first submission:

```json
{
  "startTime": "2026-09-01T06:00:00.000Z",
  "endTime": "2026-09-01T06:45:00.000Z",
  "activityType": "GENERAL",
  "participantCount": 1,
  "locationText": "복지관",
  "content": "귀가 동행",
  "notes": null
}
```

- `startTime < endTime <= now`, in UTC. The **Seoul date of the start** sets the activity and settlement month. `activityType` must be `GENERAL`, `PICKUP`, `COMMUNITY`, `EMERGENCY` or `OTHER`; choose what happened, not a conversion of `careType`.
- `participantCount` is an integer from 1 to 2,147,483,647. Trim `content` (required string, max 2,000; may be empty in a draft only). `locationText` (200) and `notes` (2,000) are optional and nullable. Do not supply GPS, photos, actor IDs, approval or verification fields.
- `HelperActivityLog` returns these seven fields (location, notes and legacy count may be null) plus `id`, `status`, `reviewNote` (nullable) and `updatedAt`. On every subsequent save or submission send the exact last `updatedAt` as `expectedUpdatedAt`; omit on first write. On `409 ACTIVITY_LOG_CHANGED` reload, do not overwrite.
- There is one log per visit. Edit only manual `DRAFT` or `REJECTED` logs. Corrections preserve the ID. Submission clears the old review decision. A submitted or approved report is read-only (`409 ACTIVITY_LOG_NOT_EDITABLE`). Staff decide each report separately. Approval enables the family projection in 6.7 and eligibility for calculation, **not** payment.

## 8. Action Availability Matrix

### 8.1 Requester

| Status | Available actions |
| --- | --- |
| `REQUESTED` | `CANCEL`, `SEND_MESSAGE` |
| `PROPOSED` | `CANCEL`, `CONFIRM_TIME`, `SEND_MESSAGE` |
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
| `COMPLETED` | `WRITE_LOG` if missing or editable; otherwise `VIEW_LOG` |
| `CANCELLED` | none; messages remain readable |

These tables assume a linked contact and an active, assigned manager with a working login. No `SEND_MESSAGE` without both parties; a proposal needs a current assignment for confirmation. Non-active managers receive `403 HELPER_NOT_ACTIVE`.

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
| Requester: Link account | `POST /recipients/link-code`, then in-person staff verification |
| Requester: New Request | `GET /recipients`, `POST /requests` |
| Requester: Request Detail | `GET /requests/:id`, message endpoints, confirm-time, cancel |
| Helper: Request List | `GET /requests` |
| Helper: Request Detail | `GET /requests/:id`, message endpoints, accept, propose-time, complete |
| Helper: Assigned Recipients | `GET /recipients` |
| Helper: Recipient Detail | `GET /recipients/:id` |
| Helper: Activity | `GET`/`POST /requests/:id/activity-log`, `POST /requests/:id/activity-log/draft` |

The frontend should refetch or replace cached `RequestDetail` with every action response. It must not optimistically invent a status transition.

## 11. Cross-client acceptance

Use isolated synthetic accounts. Before linking, a phone call must appear only to staff and the assigned manager. Verify the link, retry receipt, message exchange, proposal and callback; then book an exact-time visit through the app. Complete both, correct a rejection on the same log and inspect the actual family JSON before and after approval. Recalculating the two approved visits in one month must leave one pending row and no transfer. See the [run guide](../README.md).

## 12. CORS and Cookie Requirements

- The backend allows only configured frontend origins.
- Web requests use `credentials: "include"`.
- Production requires HTTPS and secure cookies.
- Prefer same-site frontend/API hostnames or a frontend API proxy.
- A wildcard CORS origin is incompatible with credentialed requests and must not be used.
- Frontend and backend teams must test login, reload-based restoration, authorized loading, logout, and post-logout rejection in a real browser.

## 13. Compatibility Policy

- Coordinate even additive fields with clients that validate responses using strict schemas.
- Adding an enum value requires frontend coordination because exhaustive clients may break.
- Removing or renaming fields, changing field meaning, narrowing accepted values, or changing transitions requires a new reviewed contract version.
- The backend implementation and published contract must be changed together.
- Deploy matching contract and client revisions. Never send undocumented request fields.

## 14. Explicitly Out of Scope

The following are not requester/helper pilot features. Some operations belong exclusively to the [coordinator API](dolbom-manager-admin-mvp-v1.md):

- Public helper application and onboarding
- Helper profile editing and service regions
- GPS activity start/end verification
- Standalone logs without a visit, evidence verification and staff review in the household app
- Photo upload and storage
- Withdrawals and monthly settlement views
- Push notifications
- Admin dashboard operations
- Recipient creation/editing/deletion
- Helper-recipient assignment management
- Request editing or deletion
- Helper cancellation
- Broadcast dispatch, recurring series, public self-signup and multiple contacts per recipient

## 15. Frontend Handoff Checklist

- Use the configured API base URL, never a database URL.
- Send web credentials on every authenticated request.
- Restore the session with `/auth/me` before role routing.
- Treat `401` as session loss and route to login.
- Use `code` and `reason` for error behavior.
- Render actions from `availableActions` while still handling `403` and `409` responses.
- Send the selected recipient ID, never server-owned fields. Keep the same retry key on an ambiguous response.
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
| `GET` | `/recipients` | Requester/active helper | Implemented |
| `GET` | `/recipients/:recipientId` | Requester/active helper | Implemented |
| `POST` | `/recipients/link-code` | Requester | Implemented |
| `GET` | `/requests` | Requester/active helper | Implemented |
| `POST` | `/requests` | Requester | Implemented |
| `GET` | `/requests/:requestId` | Requester/active helper | Implemented |
| `POST` | `/requests/:requestId/accept` | Active assigned helper | Implemented |
| `POST` | `/requests/:requestId/propose-time` | Active assigned helper | Implemented |
| `POST` | `/requests/:requestId/confirm-time` | Owning requester | Implemented |
| `POST` | `/requests/:requestId/cancel` | Owning requester | Implemented |
| `POST` | `/requests/:requestId/complete` | Active assigned helper | Implemented |
| `GET` | `/requests/:requestId/messages` | Owning requester/active assigned helper | Implemented |
| `POST` | `/requests/:requestId/messages` | Owning requester/active assigned helper | Implemented |
| `GET` | `/requests/:requestId/activity-log` | Active assigned helper | Implemented |
| `POST` | `/requests/:requestId/activity-log/draft` | Active assigned helper | Implemented |
| `POST` | `/requests/:requestId/activity-log` | Active assigned helper | Implemented |
