# DOUM web product API

**Revision:** 2027-01-02, additive on top of the requester/helper pilot

**Audience:** `dolbom-service` web frontend and backend developers

The [Zod schemas](../packages/contracts/src/index.ts) (`Signup*`, `Profile*`, `Household*`,
`Schedule*`, `VisitVerification*`, `FamilyReport*`, `HelperPayments*`) and
[product routes](../apps/api/src/modules/requests/product-routes.ts) define the wire format.
Everything builds on the pilot session authentication in
[requester-helper-mvp-v1.md](requester-helper-mvp-v1.md): same cookie, same error envelope,
`Cache-Control: no-store` everywhere.

## 1. Signup and profile

### `POST /auth/signup` (public)

```json
{ "kind": "SELF|GUARDIAN|HELPER", "name": "...", "email": "...", "password": "...",
  "phone": "...", "residenceRegion": "...", "serviceRegions": ["..."], "hasVehicle": true }
```

- `201 -> { "id": "<uuid>" }`. Login stays a separate `POST /auth/login` call.
- Email is normalized (trimmed, lowercased) and unique; duplicates fail `409 EMAIL_TAKEN`.
- Password: minimum 8 characters, maximum 72 bytes (bcrypt), cost factor 12.
- `HELPER` requires a non-empty `serviceRegions`; the account starts as `APPLIED` and only
  staff education/activation can activate it. Inactive managers are locked out of care
  operations (`403 HELPER_NOT_ACTIVE`) but can still log in and edit their profile.
  Name, email and phone are mirrored onto the staff-facing helper profile.
- `SELF`/`GUARDIAN` create a `REQUESTER` account; the kind is stored on the profile.

### `GET /profile`, `POST /profile`

Response/request fields are role-specific. Requesters edit `name`, `phone`,
`residenceRegion`, `contactHours`. Managers additionally edit `serviceRegions` (replaced
wholesale), `availability`, `travelRange`, `hasVehicle`, `careTypes`, and must be able to
send `changeReason`. Sending manager-only fields as a requester fails `400`.

## 2. Household linking

Household links bind a family member to the **current primary contact and one recipient**.
Staff unlinking the contact revokes every edge; members never see visits or chats booked
under a previous primary.

- `POST /household/invite` `{recipientId}` — primary only, `200 -> {code, expiresAt}`;
  9-digit code, hashed at rest, valid 10 minutes, one active code per recipient/primary.
- `POST /household/join` `{code}` — `201 -> {id, status: "PENDING"}`. No recipient data is
  ever exposed before approval. Reusing an invite never demotes an already-approved member.
- `GET /household` -> `{links: [{id, recipientId, primaryUserId, memberUserId, memberName,
  status, role: "PRIMARY"|"MEMBER", createdAt, decidedAt}]}`
- `POST /household/:id/approve|reject` — primary only, pending links only.
- `POST /household/:id/revoke` — primary anytime; members revoke their own link to leave.

Approved members act within the household: they see recipients and visits booked under the
primary, create visits (booked under the primary, recorded under the member), and use
schedules and reports like the primary.

## 3. Recurring schedules and changes

### `POST /schedules` (requester)

```json
{ "recipientId": "...", "weekdays": [1, 3], "time": "14:30", "startDate": "2027-01-04",
  "endDate": "2027-03-31", "careType": "PICKUP", "location": "...", "notes": "..." }
```

- Weekdays are JavaScript-style (`0` Sunday … `6` Saturday); `time` is KST wall-clock.
  Dates are ISO calendar dates; the span is inclusive, at most 90 days.
- Generation starts at the later of today and `startDate` and is strictly future-only;
  schedules with no future occurrences are rejected with `400`.
- Requires an active manager assignment (`409 NO_ACTIVE_HELPER_ASSIGNMENT`).
- Creates one `HelpRequest` per occurrence in `REQUESTED` state under the active
  assignment, linked by `scheduleId`, with exact times. `201 ->` schedule summary.
  `VisitSummary` carries `scheduleId`/`location` when the visit belongs to a series.
- `GET /schedules` -> `{items}`; `GET /schedules/:id` -> schedule plus `occurrences`
  (`id, status, requestedFor, confirmedFor, location, notes, canChange`). `canChange` is
  the server decision for whether that occurrence can still be individually changed or
  cancelled: future, non-terminal, and not GPS-started. Managers see schedules of
  recipients they are actively assigned to.

### Change requests

`POST /schedules/:id/changes` with `reason` plus either:

- occurrence (`requestId` present): `date`, `time`, `location`, `notes`; or
- series: `weekdays`, `time`, `careType`, `location`, `notes`.

Either party files; the **opposite party** decides (`canDecide` is party-role based).
A second pending change for the same target is refused as a duplicate. Approval is
impossible once the initiator has lost access (revoked member, former primary,
unassigned manager). `POST /changes/:id/approve|reject` applies under the recipient
row lock with status and authorization re-read inside:

- occurrence approval moves one future, unstarted, non-terminal visit (KST date/time);
- series approval updates the series and realigns only occurrences that still follow the
  old template — individually moved exceptions, started/past/terminal and already
  cancelled days are never touched, and no day holding such a visit gains a second
  occurrence. Newly generated occurrences keep the original series creator as recorder.
- already-decided or stale changes fail `409 SCHEDULE_CHANGE_NOT_EDITABLE`.

Requesters can cancel a future confirmed series occurrence before start through the
regular `POST /requests/:id/cancel`. Staff read everything at `GET /admin/schedule-changes`.

## 4. GPS visit verification

`POST /requests/:id/start` and `/finish` with `{lat, lng, accuracy}` — assigned, active
manager only, on a locked confirmed visit. All timestamps are server-side. Both return
`{verification}` in the same shape as `GET /requests/:id/verification`.

- Ordering is enforced: finish without start fails `409 VISIT_NOT_STARTED`, double start
  `409 VISIT_ALREADY_STARTED`, anything after completion `409 VISIT_ALREADY_COMPLETED`.
- `finish` completes the visit. `GET /requests/:id/verification` returns the record.
- The manual `POST /requests/:id/complete` fallback stays available even after a GPS start:
  it upserts the verification (`manuallyCompleted: true`) without inventing GPS
  coordinates.
- Activity reports copy verification GPS (start/end points, distance). A GPS start always
  supplies the report start time. A GPS finish supplies the report end time only when the
  completion itself was GPS-verified; after a mixed manual completion (`manuallyCompleted`)
  the preserved GPS start remains fixed but the helper-entered end time is used. Effective
  times are validated (ordered, not in the future). Correcting rejected or draft reports
  stays possible for GPS-derived logs too. A report counts as manual whenever there was no
  GPS start or the completion itself was manual.

## 5. Family reports and photos

`GET /requests/:id/report` (requester household scope) returns:

```json
{ "report": null | { "status": "PENDING_REVIEW|APPROVED", "startTime": "...", "endTime": "...",
    "activityType": "...", "content": "...", "locationText": "...", "photoIds": ["<uuid>"] } }
```

- Visibility additionally requires an explicit opt-in: submissions must carry
  `familyShared: true` (the only accepted value) at submission time. Without it the report
  — even approved — and its photos never reach the family, protecting legacy private
  submissions. Drafts and rejected reports — and their photos — disappear instantly.
  The family sharing notice is a frontend concern at submission time.
- The payload never includes `notes`, `reviewNote`, or GPS data. The legacy
  `approvedActivity` projection is unchanged.

### Photos

`POST /requests/:id/activity-log` and `/draft` accept an optional `photo`: one base64 JPEG
bounded at 1 MB binary (route body limit 1.5 MB; JPEG signature and pixel count verified).
The server re-encodes with sharp (EXIF/GPS metadata stripped, orientation normalized,
bounded to 1600px, quality 80). Omitting `photo` preserves the existing one; `null` removes
it; a new value replaces it. Files live in a private local store (`PHOTO_STORAGE_DIR`,
random keys, outside any public path) with metadata written in the same transaction as the
report; file deletion is best-effort after commit and only ever touches generated keys.

`GET /requests/:id/photos/:photoId` re-checks visibility on every request: requester-side
household members only while the report is shared and published, the currently assigned
active manager within their visit scope, and staff.
Responses are `image/jpeg` with `Cache-Control: no-store`. Admin review surfaces carry the
same authenticated relative URL; the helper workspace log includes `photoIds`.

## 6. Manager payments

- `GET /payments` -> `{balance, settlements, withdrawals}`. Balance is approved
  settlements minus requested and paid withdrawals; pending settlements never count.
- `POST /payments/withdrawals` `{amount}` requires a UUID `Idempotency-Key` header
  (`400 IDEMPOTENCY_KEY_REQUIRED` otherwise). The helper profile row is locked exactly like
  settlement cancellation, so concurrent withdrawals cannot overdraft: exactly one wins.
  Replaying a key with the same amount returns the original withdrawal; replaying with a
  different amount fails `409 INTAKE_KEY_REUSED`. `409 WITHDRAWAL_EXCEEDS_BALANCE` when the
  amount is too high. No bank execution happens here; staff mark payouts paid separately.

## 7. Environment

- `PHOTO_STORAGE_DIR` — private photo directory (default `.data/photos` under the API cwd).
- Everything else is unchanged from the pilot (`DATABASE_URL`, session, CORS settings).
