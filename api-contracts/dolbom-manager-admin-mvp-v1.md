# 다로리 돌봄 매니저(관리자) MVP API 계약서

**계약 버전:** 1.1.0-draft
**대상:** `dolbom-manager` 관리자 프론트엔드 및 공용 백엔드 팀
**제품 근거:** `docs/srcdoc.pdf`의 관리자 화면 명세와 이후 확정된 MVP 결정
**API 형식:** 공용 Fastify 백엔드를 사용하는 HTTPS JSON API

## 1. 계약 상태

이 문서는 돌봄 매니저 관리자 화면을 위한 프론트엔드 통합 계약이다. 관리자 프론트엔드는 이 문서만으로 타입, 목업, 로딩·빈 화면·오류 상태를 구현할 수 있어야 한다.

현재 백엔드에 구현된 공용 엔드포인트는 다음뿐이다.

- `GET /health`
- `POST /auth/login`
- `GET /auth/me`
- `POST /auth/logout`

이 문서의 `/admin/*` 엔드포인트는 계약으로 확정되었지만 아직 구현되지 않았다. 백엔드가 해당 경로를 배포하기 전까지 프론트엔드는 이 문서에 맞춘 목업을 사용해야 하며, PostgreSQL에 직접 연결하거나 데이터베이스 자격 증명을 받아서는 안 된다. `daroli-admin`은 화면을 직접 다시 설계하지 않고 이 계약을 `DataSource` 어댑터에서 변환해 사용한다.

`srcdoc.pdf`에 없는 관리자 요청 상태 변경은 의도적으로 포함하지 않는다. 관리자는 기존 요청을 조회·검색·감시할 수 있지만, 이미 생성된 요청의 상태를 강제로 바꾸지 않는다.

## 2. 기본 URL, 전송, 인증

로컬 API 기본 URL은 다음과 같다.

```text
http://localhost:4000
```

배포 환경에서는 프론트엔드 환경 변수로 각 환경의 기본 URL을 제공한다. `daroli-admin`은 `NEXT_PUBLIC_API_URL`을 사용하며, 로컬 값은 `http://localhost:4000`이다. 본 문서의 경로는 기본 URL 뒤에 그대로 붙인다.

모든 JSON 요청은 다음 헤더를 사용한다.

```http
Content-Type: application/json
Accept: application/json
```

웹 관리자 프론트엔드는 서버가 설정한 HttpOnly `darori_session` 쿠키를 사용한다. 인증이 필요한 모든 요청에 `credentials: "include"`를 설정해야 한다.

```ts
fetch(`${API_URL}/admin/requests`, {
  credentials: "include"
});
```

프론트엔드 JavaScript는 세션 쿠키를 읽거나 저장해서는 안 된다. 네이티브 클라이언트가 관리자를 지원할 경우에는 기존 계약과 동일하게 `Authorization: Bearer <sessionToken>`을 사용한다.

관리자 웹은 화면 진입 시 `GET /auth/me`로 세션과 역할을 확인한다. `ADMIN`이 아니거나 `401`을 받으면 관리자 화면을 표시하지 않고 로그인 화면으로 이동한다. 로컬 개발 시 API의 `WEB_ORIGIN`에는 `http://localhost:3000`을 포함해야 한다.

### 2.1 관리자 화면 용어 매핑

`daroli-admin` 화면에서 쓰는 **매니저(manager)** 는 API의 **헬퍼(helper)** 와 같은 사람이다. 화면의 **지급(payout)** 은 API의 **출금(withdrawal)** 이다. 이 용어 차이는 프론트엔드 `DataSource` 어댑터에서만 변환하며, API 경로와 응답은 모두 `helper`, `withdrawal`을 사용한다.

## 3. 권한 및 도메인 규칙

### 3.1 관리자 권한

- 모든 `/admin/*` 경로는 인증된 `ADMIN` 역할만 사용할 수 있다.
- `REQUESTER` 또는 `HELPER`가 접근하면 `403 FORBIDDEN`을 반환한다.
- `ADMIN`은 운영 목적상 전체 대상자, 매니저, 요청, 활동일지, 정산 및 출금 요청을 조회할 수 있다.
- 비밀번호 해시, 세션 토큰·해시 등 인증 비밀값은 어떤 관리자 응답에도 포함하지 않는다.

### 3.2 대상자와 계정

- **대상자(recipient)** 는 실제 돌봄을 받는 사람이다.
- 대상자는 직접 디지털 서비스를 쓰는 계정과 연결될 수 있지만, 전화로 등록되는 대상자는 로그인 자격 증명 없이 서비스 프로필만 가질 수 있다.
- 관리자 수동 등록은 가짜 이메일이나 임시 비밀번호를 만들지 않는다.
- 수동 등록 대상자의 계정 연결은 미래 확장 항목이다. 이 버전에서는 연결 여부만 응답으로 제공하며 계정을 연결하는 엔드포인트는 제공하지 않는다.
- 대상자는 동시에 하나의 활성 매니저 배정만 가질 수 있다.
- 대상자 삭제 UI는 실제 데이터 삭제가 아니라 **보관(archive)** 이다. 보관된 대상자는 일반 목록에서 숨기고 신규 요청·신규 배정을 막지만 과거 요청, 활동일지, 정산 이력은 보존한다.
- 대상자는 선택적 `phone` 연락처를 가질 수 있다. `CHILD` 대상자는 선택적 정수 `age`(0~17)를 가질 수 있으며, `ELDERLY` 대상자의 `age`는 항상 `null`이다.

### 3.3 요청, 일지, 정산 흐름

```text
관리자 대리 요청 생성 -> REQUESTED
REQUESTED -> PROPOSED -> CONFIRMED -> COMPLETED / CANCELLED
                                      |
                                      v
                              활동일지 제출(PENDING_REVIEW)
                                      |
                        관리자 승인 / 반려
                         |               |
                         v               v
                      APPROVED        REJECTED
                         |
                         v
                  월별 정산 산정(PENDING)
                         |
                  관리자 정산 승인(APPROVED)
                         |
                   출금 가능 잔액 반영
                         |
                출금 요청 -> PAID / REJECTED
```

규칙:

- 관리자는 전화 접수 등으로 대상자를 대신해 정상적인 `REQUESTED` 요청을 생성할 수 있다.
- 관리자는 기존 요청의 상태를 수정, 확정, 취소, 완료 처리하거나 강제로 재배정하지 않는다.
- 활동일지는 `PENDING_REVIEW` 상태에서만 승인 또는 반려할 수 있다. 반려 사유는 필수다.
- 승인된 활동일지만 해당 월 정산 산정 대상에 포함된다.
- 정산 재산정은 아직 `PENDING`인 정산만 갱신한다.
- 정산 승인 취소는 취소 후 매니저의 출금 가능 잔액이 음수가 되지 않을 때만 허용한다.
- 출금은 외부 계좌 이체 후 관리자가 결과를 기록하는 운영 절차다. API는 은행 이체를 실행하지 않는다.
- `ACTIVE` 헬퍼의 비활성화는 활성 배정 또는 종료되지 않은 요청이 남아 있으면 `409 CONFLICT`, `ACTIVE_HELPER_WORK_EXISTS`를 반환한다. 관리자가 먼저 배정을 종료하고 해당 요청이 종료 상태가 된 뒤 다시 시도해야 한다.

## 4. 공통 규약

### 4.1 ID, 날짜, 금액

- 공개 ID는 해석하면 안 되는 UUID 문자열이다.
- 날짜·시간은 RFC 3339 UTC 문자열이다. 예: `2026-09-01T05:00:00Z`
- 월 단위 조회는 `YYYY-MM` 형식을 사용한다. 예: `2026-09`
- 프론트엔드는 표시 시 `Asia/Seoul`로 변환한다.
- 모든 금액은 부동소수점이 아닌 정수 원(KRW)이다.

### 4.2 null, 미제공 값, 페이지네이션

- 문서에서 nullable로 표시한 응답 필드는 값이 없을 때 `null`로 반환한다.
- 클라이언트가 보내는 body는 문서화되지 않은 필드를 거부한다.
- 서버가 소유하는 ID, 상태, 역할, 시간, 승인자 정보는 클라이언트가 직접 작성할 수 없다.
- 목록은 커서 페이지네이션을 사용한다. `limit` 기본값은 `20`, 최소 `1`, 최대 `50`이다.

```json
{
  "items": [],
  "pageInfo": {
    "nextCursor": null,
    "hasMore": false
  }
}
```

`cursor`는 불투명한 서버 값이며 프론트엔드는 만들거나 해석하지 않는다.

### 4.3 오류 형식

모든 비정상 JSON 응답은 아래 형식을 사용한다.

```json
{
  "error": {
    "code": "CONFLICT",
    "reason": "ACTIVITY_LOG_NOT_REVIEWABLE",
    "message": "이 활동일지는 현재 검토할 수 없습니다."
  }
}
```

| 코드 | 일반 HTTP 상태 | 의미 |
| --- | ---: | --- |
| `VALIDATION_ERROR` | 400 | 경로, 쿼리 또는 body가 유효하지 않음 |
| `UNAUTHENTICATED` | 401 | 세션이 없거나 만료·취소됨 |
| `FORBIDDEN` | 403 | 관리자 역할 또는 운영 상태가 아님 |
| `NOT_FOUND` | 404 | 대상 리소스가 없음 |
| `CONFLICT` | 409 | 현재 도메인 상태상 작업 불가 |
| `INTERNAL_ERROR` | 500 | 예상하지 못한 서버 오류 |

안정적인 `reason` 값:

- `RECIPIENT_ARCHIVED`
- `ACTIVE_HELPER_ASSIGNMENT_EXISTS`
- `ACTIVE_HELPER_WORK_EXISTS`
- `HELPER_NOT_ELIGIBLE`
- `INVALID_HELPER_STATUS_TRANSITION`
- `ACTIVITY_LOG_NOT_REVIEWABLE`
- `SETTLEMENT_NOT_PENDING`
- `SETTLEMENT_REVERSAL_WOULD_NEGATE_BALANCE`
- `WITHDRAWAL_NOT_REQUESTED`
- `BUDGET_NOT_CONFIGURED`

프론트엔드는 사람이 읽는 `message`가 아니라 `code`와 `reason`을 기준으로 처리한다.

## 5. 열거형

### 5.1 매니저 상태

| API 값 | 의미 |
| --- | --- |
| `APPLIED` | 지원 또는 수동 등록 후 교육 대기 |
| `EDUCATED` | 필수 교육 이수 확인됨 |
| `ACTIVE` | 요청 배정 및 활동일지 작성 가능 |
| `INACTIVE` | 현재 운영 활동 불가 |

허용 전이:

```text
APPLIED -> EDUCATED -> ACTIVE <-> INACTIVE
```

### 5.2 대상자 유형

- `CHILD` — 아동
- `ELDERLY` — 어르신

### 5.3 요청 상태

- `REQUESTED`
- `PROPOSED`
- `CONFIRMED`
- `COMPLETED`
- `CANCELLED`

### 5.4 활동일지 상태

- `DRAFT`
- `PENDING_REVIEW`
- `APPROVED`
- `REJECTED`

### 5.5 정산 상태

- `PENDING`
- `APPROVED`
- `CANCELLED`

`PAID`는 월별 활동 정산이 아니라 실제 출금 지급 상태가 필요한 미래 확장용 값이다. 본 관리자 MVP에서 월별 정산 승인 뒤의 실제 지급 결과는 출금 요청에서 관리한다.

### 5.6 출금 요청 상태

- `REQUESTED`
- `PAID`
- `REJECTED`

### 5.7 활동 유형

관리자 화면의 활동일지는 아래 활동 유형을 사용한다. API는 `activityType` 필드로 반환한다.

- `GENERAL`
- `PICKUP`
- `COMMUNITY`
- `EMERGENCY`
- `OTHER`

이전 목업의 `URGENT` 값은 `EMERGENCY`로 교체한다. 요청의 `careType`과 활동일지의 `activityType`은 서로 다른 필드이며 자동 변환하지 않는다.

## 6. 공용 응답 객체

### 6.1 `AdminRecipientSummary`

```json
{
  "id": "a1b2c3d4-0000-4000-8000-000000000001",
  "name": "최할머니",
  "type": "ELDERLY",
  "age": null,
  "region": "청도읍",
  "address": "청도읍 고수리 100",
  "phone": "010-2222-0001",
  "careNeeds": "말벗, 병원 동행, 반찬 배달",
  "assignedHelper": {
    "id": "a1b2c3d4-0000-4000-8000-000000000010",
    "name": "김도율"
  },
  "account": {
    "isLinked": false
  },
  "isArchived": false,
  "createdAt": "2026-08-10T01:00:00Z",
  "updatedAt": "2026-08-10T01:00:00Z"
}
```

`age`, `address`, `phone`, `careNeeds`는 값이 없으면 `null`이다. `assignedHelper`는 미배정이면 `null`이다. `account`는 연결된 경우에만 `userId`를 포함할 수 있으며, 이메일·비밀번호·세션 정보는 반환하지 않는다.

### 6.2 `AdminHelperSummary`

```json
{
  "id": "a1b2c3d4-0000-4000-8000-000000000010",
  "name": "김도율",
  "email": "doyul@example.com",
  "phone": "010-1234-5678",
  "status": "ACTIVE",
  "residenceRegion": "청도읍",
  "serviceRegions": ["청도읍", "화양읍"],
  "hasVehicle": true,
  "assignedRecipientCount": 2,
  "monthlyActivityCount": 2,
  "lifetimeActivityCount": 5,
  "approvedSettlementAmount": 20000,
  "paidWithdrawalAmount": 15000,
  "withdrawableBalance": 5000,
  "educationCompletedAt": "2026-08-01T00:00:00Z",
  "approvedAt": "2026-08-02T00:00:00Z"
}
```

`email`은 로그인 계정이 아직 연결되지 않았거나 수집되지 않은 경우 `null`이다.

### 6.3 `AdminRequestListItem`

```json
{
  "id": "a1b2c3d4-0000-4000-8000-000000000100",
  "status": "REQUESTED",
  "careType": "COMPANIONSHIP",
  "requestedFor": "2026-09-03T07:00:00Z",
  "exactTimeRequired": false,
  "recipient": { "id": "...", "name": "최할머니", "region": "청도읍" },
  "helper": { "id": "...", "name": "김도율" },
  "createdBy": "ADMIN",
  "createdAt": "2026-09-01T01:00:00Z"
}
```

`helper`는 아직 활성 배정이 없으면 `null`이다. `createdBy`는 `ADMIN` 또는 `REQUESTER`다.

### 6.4 `AdminActivityLog`

```json
{
  "id": "a1b2c3d4-0000-4000-8000-000000000200",
  "status": "PENDING_REVIEW",
  "activityDate": "2026-08-13T00:00:00Z",
  "startTime": "2026-08-13T00:30:00Z",
  "endTime": "2026-08-13T02:00:00Z",
  "activityType": "COMMUNITY",
  "locationText": "청도군 놀이터",
  "participantCount": 2,
  "content": "놀이터에서 함께 놀이 활동",
  "notes": null,
  "gpsDistanceMeters": 740,
  "gpsStart": { "lat": 35.6474, "lng": 128.7357, "at": "2026-08-13T00:30:00Z" },
  "gpsEnd": { "lat": 35.6478, "lng": 128.7361, "at": "2026-08-13T02:00:00Z" },
  "isManual": false,
  "photos": [
    {
      "id": "a1b2c3d4-0000-4000-8000-000000000201",
      "url": "https://files.example.invalid/signed-url",
      "contentType": "image/jpeg",
      "byteSize": 123456
    }
  ],
  "helper": { "id": "...", "name": "김도율" },
  "recipient": { "id": "...", "name": "최할머니" },
  "requestId": "a1b2c3d4-0000-4000-8000-000000000100",
  "reviewNote": null,
  "submittedAt": "2026-08-13T03:00:00Z",
  "reviewedAt": null
}
```

`gpsStart`, `gpsEnd`, `gpsDistanceMeters`는 수동 완료 일지에서는 `null`이고 이때 `isManual`은 `true`다. 사진 `url`은 권한이 있는 관리자를 위해 서버가 발급한 임시 URL이다. 영구 저장 URL이나 저장소 키는 반환하지 않는다.

### 6.5 `Settlement`

```json
{
  "id": "a1b2c3d4-0000-4000-8000-000000000300",
  "month": "2026-08",
  "helper": { "id": "...", "name": "김도율" },
  "activityCount": 2,
  "unitPrice": 10000,
  "amount": 20000,
  "status": "PENDING",
  "approvedAt": null,
  "createdAt": "2026-09-01T00:00:00Z",
  "updatedAt": "2026-09-01T00:00:00Z"
}
```

### 6.6 `Withdrawal`

```json
{
  "id": "a1b2c3d4-0000-4000-8000-000000000400",
  "helper": { "id": "...", "name": "김도율" },
  "amount": 15000,
  "status": "REQUESTED",
  "rejectionReason": null,
  "requestedAt": "2026-09-02T00:00:00Z",
  "paidAt": null,
  "rejectedAt": null
}
```

## 7. 엔드포인트 계약

### 7.1 대시보드

#### `GET /admin/dashboard/budget`

이번 달 예산 KPI와 전체·월별 예산 현황을 반환한다.

인증: `ADMIN`
쿼리: `month` 선택, `YYYY-MM`; 미입력 시 아시아/서울 기준 현재 월

성공 `200 OK`:

```json
{
  "month": "2026-08",
  "pendingReviewCount": 4,
  "activityUnitPrice": 10000,
  "estimatedMonthlyActivityCost": 200000,
  "overall": {
    "totalBudget": 20000000,
    "paidWithdrawalAmount": 15000,
    "approvedUnpaidSettlementAmount": 5000,
    "pendingSettlementAmount": 0,
    "usageRate": 0.001,
    "remainingBudget": 19980000,
    "averageActivityPayment": 20000,
    "estimatedRemainingActivityCount": 999
  },
  "monthly": {
    "monthlyBudget": 3000000,
    "approvedSettlementAmount": 20000,
    "pendingSettlementAmount": 0,
    "remainingBudget": 2980000,
    "usageRate": 0.0067
  }
}
```

예산이 설정되지 않은 경우 `totalBudget` 또는 `monthlyBudget`은 `null`이며, 해당 예산의 사용률·잔여 예측값도 `null`이다.

#### `GET /admin/dashboard/helpers`

매니저 탭의 활성 매니저 수, 지급 현황 및 지역별 매니저 통계를 반환한다.

인증: `ADMIN`
쿼리: `month` 선택

성공 `200 OK`의 핵심 필드:

```json
{
  "month": "2026-08",
  "activeHelperCount": 4,
  "helperPayments": ["AdminHelperSummary"],
  "regions": [
    {
      "region": "청도읍",
      "activeHelperCount": 2,
      "assignedHelperCount": 1,
      "recipientCount": 2,
      "monthlyActivityCount": 2,
      "isUnderstaffed": false
    }
  ]
}
```

#### `GET /admin/dashboard/recipients`

대상자 탭의 대상자 수, 최근 6개월 일지 추이 및 지역별 돌봄 수요를 반환한다.

인증: `ADMIN`
쿼리: `month` 선택

`isUnderstaffed`는 대상자가 있으면서 활성 매니저가 없거나, 활성 매니저 1명당 대상자가 3명 이상인 지역에서 `true`다.

```json
{
  "month": "2026-08",
  "recipientCounts": { "total": 4, "elderly": 2, "child": 2 },
  "monthlyActivity": { "total": 2, "submitted": 2, "approved": 0 },
  "activityTrend": [
    { "month": "2026-03", "submittedCount": 0, "approvedCount": 0 }
  ],
  "regions": [
    {
      "region": "청도읍",
      "recipientCount": 2,
      "monthlyActivityCount": 2,
      "activeHelperCount": 2,
      "isUnderstaffed": false
    }
  ]
}
```

### 7.2 요청 현황

#### `GET /admin/requests`

모든 요청을 읽기 전용으로 검색·필터링한다.

인증: `ADMIN`

| 쿼리 | 형식 | 규칙 |
| --- | --- | --- |
| `search` | string | 대상자명, 매니저명, 요청 내용 검색 |
| `status` | enum | 여러 값은 쉼표로 구분 가능 |
| `recipientId` | UUID | 선택 |
| `helperId` | UUID | 선택 |
| `region` | string | 선택 |
| `from` / `to` | RFC 3339 | 희망 일시 범위, 선택 |
| `limit` / `cursor` | 공통 규약 | 선택 |

성공 `200 OK`: `AdminRequestListItem`의 페이지네이션 목록.

#### `GET /admin/requests/:requestId`

요청 현황 상세를 반환한다. 요청 상태를 수정하는 필드는 제공하지 않는다.

인증: `ADMIN`
성공 `200 OK`: `AdminRequestListItem`에 `notes`, `proposedFor`, `confirmedFor`, `cancelledAt`, `completedAt`, `updatedAt`을 더한 객체.

#### `POST /admin/recipients/:recipientId/requests`

전화 등으로 접수된 요청을 대상자 대신 생성한다.

인증: `ADMIN`

요청 body:

```json
{
  "careType": "HOSPITAL_RIDE",
  "requestedFor": "2026-09-03T07:00:00Z",
  "exactTimeRequired": true,
  "notes": "병원 이동 도움이 필요합니다."
}
```

성공 `201 Created`: `AdminRequestListItem`.

서버는 대상자의 활성 매니저 배정이 있을 때만 해당 매니저를 자동 연결한다. 이 생성 작업은 기존 요청을 변경하지 않으며, 새 요청 상태는 항상 `REQUESTED`다.

### 7.3 활동일지 검토

#### `GET /admin/activity-logs`

활동일지 검토 목록을 반환한다.

인증: `ADMIN`

| 쿼리 | 형식 |
| --- | --- |
| `month` | `YYYY-MM`, 선택 |
| `status` | `DRAFT`, `PENDING_REVIEW`, `APPROVED`, `REJECTED`; 선택 |
| `helperId` | UUID, 선택 |
| `limit` / `cursor` | 공통 규약 |

성공 `200 OK`: `AdminActivityLog`의 페이지네이션 목록. 목록 응답의 사진은 첫 번째 사진의 축소 URL만 반환할 수 있다.

#### `GET /admin/activity-logs/:activityLogId`

사진, GPS 거리, 대상자·매니저, 활동 내용 및 검토 정보를 포함한 전체 활동일지를 반환한다.

인증: `ADMIN`
성공 `200 OK`: `AdminActivityLog`.

#### `POST /admin/activity-logs/:activityLogId/approve`

`PENDING_REVIEW` 활동일지를 승인한다.

인증: `ADMIN`
요청 body: 없음
성공 `200 OK`: 갱신된 `AdminActivityLog`.

승인 시 `status`는 `APPROVED`가 되고 `reviewedAt`이 설정된다. 이미 승인·반려·초안 상태라면 `409 CONFLICT`, `ACTIVITY_LOG_NOT_REVIEWABLE`을 반환한다.

#### `POST /admin/activity-logs/:activityLogId/reject`

`PENDING_REVIEW` 활동일지를 반려한다.

인증: `ADMIN`

```json
{ "reason": "활동 장소 또는 사진 정보를 보완해 주세요." }
```

`reason`은 공백을 제외하고 1~500자여야 한다. 성공 `200 OK`에 갱신된 `AdminActivityLog`을 반환한다.

### 7.4 대상자 관리

#### `GET /admin/recipients`

대상자를 검색·필터링한다.

인증: `ADMIN`

| 쿼리 | 설명 |
| --- | --- |
| `search` | 이름, 지역, 매니저명 검색 |
| `type` | `CHILD` 또는 `ELDERLY` |
| `helperId` | 담당 매니저 ID |
| `unassignedOnly` | `true`면 미배정 대상자만 반환 |
| `includeArchived` | 기본 `false`; `true`면 보관 대상자도 포함 |
| `limit` / `cursor` | 공통 규약 |

성공 `200 OK`: `AdminRecipientSummary`의 페이지네이션 목록.

#### `POST /admin/recipients`

전화 접수 또는 운영 등록으로 로그인 없는 대상자 서비스 프로필을 만든다.

인증: `ADMIN`

```json
{
  "name": "최할머니",
  "type": "ELDERLY",
  "region": "청도읍",
  "age": null,
  "address": "청도읍 고수리",
  "phone": "010-2222-0001",
  "careNeeds": "말벗, 병원 동행, 반찬 배달"
}
```

`name`, `type`, `region`은 필수다. `region`은 서비스가 허용한 읍·면 값이어야 한다. `age`는 `CHILD`일 때만 0~17 정수로 허용하며, `phone`은 선택이다. 성공 `201 Created`: `AdminRecipientSummary`.

#### `GET /admin/recipients/:recipientId`

대상자의 상세 주소, 돌봄 필요사항, 계정 연결 상태 및 활성 배정 정보를 반환한다.

인증: `ADMIN`
성공 `200 OK`: `AdminRecipientSummary`에 활성 `assignment`를 더한 객체.

#### `PATCH /admin/recipients/:recipientId`

대상자의 기본 정보를 수정한다. `isArchived`, 담당 매니저, 계정 연결, 생성·수정 시간은 body에 넣을 수 없다.

인증: `ADMIN`

```json
{
  "name": "최할머니",
  "type": "ELDERLY",
  "age": null,
  "region": "청도읍",
  "address": "청도읍 고수리 100",
  "phone": "010-2222-0001",
  "careNeeds": "말벗, 병원 동행"
}
```

모든 필드는 선택이지만 빈 body는 거부한다. 성공 `200 OK`: 갱신된 대상자.

#### `POST /admin/recipients/:recipientId/archive`

대상자를 보관한다.

인증: `ADMIN`
요청 body: 없음
성공 `200 OK`: `isArchived: true`인 대상자.

활성 배정이 있으면 서버가 먼저 종료 처리하거나 `409 CONFLICT`, `ACTIVE_HELPER_ASSIGNMENT_EXISTS`를 반환한다. 구현 시 어느 방식을 채택했는지는 배포 전 계약 개정으로 명시해야 하며, 이 버전의 기본 동작은 충돌 반환이다.

#### `POST /admin/recipients/:recipientId/restore`

보관된 대상자를 다시 운영 목록에 표시한다.

인증: `ADMIN`
성공 `200 OK`: `isArchived: false`인 대상자.

#### `POST /admin/recipients/:recipientId/assign-helper`

대상자에게 하나의 활성 매니저를 배정한다.

인증: `ADMIN`

```json
{
  "helperId": "a1b2c3d4-0000-4000-8000-000000000010",
  "activeFrom": "2026-09-01T00:00:00Z"
}
```

`helperId`는 `ACTIVE` 상태여야 한다. 기존 활성 배정이 있으면 새 배정을 만들지 않고 `409 CONFLICT`를 반환한다. 성공 `200 OK`: 갱신된 대상자 상세.

#### `POST /admin/recipients/:recipientId/unassign-helper`

현재 활성 배정을 종료한다.

인증: `ADMIN`

```json
{ "activeTo": "2026-09-01T00:00:00Z" }
```

성공 `200 OK`: 담당 매니저가 `null`인 대상자 상세.

### 7.5 매니저 관리

#### `GET /admin/helpers`

매니저 목록과 PDF에 정의된 활동·지급 통계를 반환한다.

인증: `ADMIN`

| 쿼리 | 설명 |
| --- | --- |
| `search` | 이름, 이메일, 지역 검색 |
| `status` | 매니저 상태 |
| `region` | 거주 또는 활동 지역 |
| `month` | 통계 기준 월, `YYYY-MM` |
| `limit` / `cursor` | 공통 규약 |

성공 `200 OK`: `AdminHelperSummary`의 페이지네이션 목록과 합계 행용 `summary` 객체.

#### `POST /admin/helpers`

관리자가 매니저 지원 프로필을 수동 등록한다.

인증: `ADMIN`

```json
{
  "name": "김도율",
  "phone": "010-1234-5678",
  "email": "doyul@example.com",
  "residenceRegion": "청도읍",
  "serviceRegions": ["청도읍", "화양읍"],
  "hasVehicle": true
}
```

`name`, `phone`, `residenceRegion`, `serviceRegions`는 필수다. `email`은 향후 로그인 연결을 위해 선택이다. 이 엔드포인트는 비밀번호·초대 토큰을 반환하지 않으며 생성 상태는 `APPLIED`다. 성공 `201 Created`: `AdminHelperSummary`.

#### `GET /admin/helpers/:helperId`

매니저의 기본 정보, 활동 지역, 담당 대상자 수, 월별·누적 활동, 정산·출금 통계를 반환한다.

인증: `ADMIN`
성공 `200 OK`: `AdminHelperSummary` 확장 객체.

#### `PATCH /admin/helpers/:helperId`

매니저의 이름, 이메일, 연락처, 거주 지역, 활동 지역, 차량 보유 여부를 수정한다. `status` 및 교육·승인 시간은 이 경로에서 바꿀 수 없다. 이메일은 `null`로 지울 수 있지만 비밀번호·초대 정보는 이 경로에서 다루지 않는다.

인증: `ADMIN`
성공 `200 OK`: 갱신된 `AdminHelperSummary`.

#### `POST /admin/helpers/:helperId/complete-education`

`APPLIED` 매니저의 교육 이수를 확인하여 `EDUCATED`로 전환한다.

인증: `ADMIN`
요청 body: 없음
성공 `200 OK`: 갱신된 매니저.

#### `POST /admin/helpers/:helperId/activate`

`EDUCATED` 또는 `INACTIVE` 매니저를 `ACTIVE`로 전환한다.

인증: `ADMIN`
요청 body: 없음
성공 `200 OK`: 갱신된 매니저.

#### `POST /admin/helpers/:helperId/deactivate`

활성 매니저를 `INACTIVE`로 전환한다.

인증: `ADMIN`

```json
{ "reason": "당분간 활동이 어렵다고 확인되었습니다." }
```

`reason`은 선택이며 제공 시 1~500자다. 활성 배정 또는 종료되지 않은 요청이 있으면 `409 CONFLICT`, `ACTIVE_HELPER_WORK_EXISTS`를 반환한다. 이 버전에서 비활성화는 과거 기록을 삭제하지 않는다.

### 7.6 활동비 정산 및 출금

#### `GET /admin/settlements`

월별 매니저 활동비 정산 목록을 반환한다.

인증: `ADMIN`

| 쿼리 | 설명 |
| --- | --- |
| `month` | `YYYY-MM`, 필수 |
| `status` | `PENDING`, `APPROVED`, `CANCELLED`; 선택 |
| `helperId` | 선택 |
| `limit` / `cursor` | 공통 규약 |

성공 `200 OK`: `Settlement` 목록 및 `totalAmount`, `helperCount`, `pendingAmount`, `approvedAmount` 요약.

#### `POST /admin/settlements/calculate`

한 달의 승인 활동일지로 `PENDING` 정산을 생성하거나 재산정한다.

인증: `ADMIN`

```json
{ "month": "2026-08" }
```

성공 `200 OK`:

```json
{
  "month": "2026-08",
  "createdCount": 3,
  "updatedPendingCount": 1,
  "skippedApprovedCount": 2,
  "settlements": ["Settlement"]
}
```

활동 단가가 미설정이면 `409 CONFLICT`, `BUDGET_NOT_CONFIGURED`을 반환한다. `APPROVED` 또는 `CANCELLED` 정산은 재산정하지 않는다.

#### `GET /admin/settlements/:settlementId`

매니저, 활동 건수, 단가, 산정 금액과 승인 시간을 반환한다.

인증: `ADMIN`
성공 `200 OK`: `Settlement`.

#### `POST /admin/settlements/:settlementId/approve`

`PENDING` 정산을 승인하고 해당 금액을 매니저 출금 가능 잔액에 반영한다.

인증: `ADMIN`
요청 body: 없음
성공 `200 OK`: `status: "APPROVED"`인 `Settlement`.

#### `POST /admin/settlements/:settlementId/cancel`

승인한 정산을 취소한다.

인증: `ADMIN`
요청 body: 없음
성공 `200 OK`: `status: "CANCELLED"`인 `Settlement`.

취소 뒤 출금 가능 잔액이 음수가 되면 `409 CONFLICT`, `SETTLEMENT_REVERSAL_WOULD_NEGATE_BALANCE`를 반환한다.

#### `GET /admin/withdrawals`

매니저 출금 요청 목록을 반환한다.

인증: `ADMIN`

| 쿼리 | 설명 |
| --- | --- |
| `month` | 요청일 기준 `YYYY-MM`, 선택 |
| `status` | `REQUESTED`, `PAID`, `REJECTED`; 선택 |
| `helperId` | 선택 |
| `limit` / `cursor` | 공통 규약 |

성공 `200 OK`: `Withdrawal`의 페이지네이션 목록.

#### `GET /admin/withdrawals/:withdrawalId`

출금 요청의 매니저, 금액, 상태 및 반려 사유를 반환한다.

인증: `ADMIN`
성공 `200 OK`: `Withdrawal`.

#### `POST /admin/withdrawals/:withdrawalId/mark-paid`

외부 이체가 실제로 완료된 출금 요청을 지급 완료 처리한다.

인증: `ADMIN`

```json
{ "paidAt": "2026-09-03T04:30:00Z" }
```

`paidAt`은 선택이며 미입력 시 서버 현재 시간을 사용한다. 성공 `200 OK`: `status: "PAID"`인 `Withdrawal`.

#### `POST /admin/withdrawals/:withdrawalId/reject`

대기 중인 출금 요청을 반려하고 출금 가능 잔액을 복원한다.

인증: `ADMIN`

```json
{ "reason": "계좌 정보 확인이 필요합니다." }
```

`reason`은 필수이며 1~500자다. 성공 `200 OK`: `status: "REJECTED"`인 `Withdrawal`.

### 7.7 시스템 설정

#### `GET /admin/settings`

운영 기준 단가와 예산 설정을 반환한다.

인증: `ADMIN`

```json
{
  "activityUnitPrice": 10000,
  "totalBudget": 20000000,
  "monthlyBudget": 3000000,
  "updatedAt": "2026-09-01T00:00:00Z"
}
```

`totalBudget`, `monthlyBudget`이 `null`이면 미설정이다.

#### `PUT /admin/settings`

활동 1회 기준 단가와 전체·월별 예산을 저장한다.

인증: `ADMIN`

```json
{
  "activityUnitPrice": 10000,
  "totalBudget": 20000000,
  "monthlyBudget": 3000000
}
```

`activityUnitPrice`는 0보다 큰 정수여야 한다. 예산은 0 이상 정수 또는 `null`이다. 0은 예산을 소진한 값이 아니라 미설정으로 다루지 않으며, 미설정은 명시적으로 `null`을 사용한다. 성공 `200 OK`: 갱신된 설정.

## 8. 화면 매핑

| PDF 관리자 화면 | API |
| --- | --- |
| 대시보드: 예산 | `GET /admin/dashboard/budget` |
| 대시보드: 매니저 | `GET /admin/dashboard/helpers` |
| 대시보드: 돌봄 수요자 | `GET /admin/dashboard/recipients` |
| 요청 현황 | `GET /admin/requests`, `GET /admin/requests/:requestId` |
| 일지 검토 | `/admin/activity-logs` 목록·상세·승인·반려 |
| 대상자 관리 | `/admin/recipients` 목록·등록·수정·보관·배정 (`phone`, 아동 `age` 포함) |
| 매니저 관리 | `/admin/helpers` 목록·등록·수정·교육·활성화·비활성화 |
| 활동비 관리 | `/admin/settlements`, `/admin/withdrawals` |
| 시스템 설정 | `GET` / `PUT /admin/settings` |

## 9. 구현 전 데이터 모델 보완 항목

현재 Prisma 스키마에는 이 계약을 위해 다음 보완이 필요하다.

- `Recipient`의 보관 상태와 보관 시간을 저장하는 필드
- `Recipient`의 선택적 `phone`, 아동 전용 `age` 필드
- `ActivityLog`의 `CareType`과 분리된 `ActivityType`(`GENERAL`, `PICKUP`, `COMMUNITY`, `EMERGENCY`, `OTHER`) 및 선택적 GPS 시작·종료 기록
- 전화 등록 대상자와 향후 계정 연결을 안전하게 표현하는 모델 또는 필드
- 매니저 수동 등록을 위해 계정이 아직 연결되지 않은 매니저 프로필과 선택적 이메일을 표현하는 모델 또는 초대 흐름
- 출금 요청의 금액, 상태, 반려 사유, 요청·지급 시간을 저장하는 모델
- 관리자 수행자와 수행 시간을 기록하는 승인·반려·정산·출금 감사 정보

이 항목들은 계약된 관리자 기능을 위한 백엔드 작업이며, 프론트엔드는 데이터베이스 구조를 전제로 구현하지 않는다.

## 10. 명시적 범위 제외

- 은행 또는 결제 서비스와의 실제 송금 연동
- 관리자에 의한 기존 요청 상태 강제 변경
- 관리자에 의한 요청자·매니저 메시지 대화 내용 열람
- 지도 경계(GeoJSON) 자체의 API 제공
- 대상자 또는 매니저 계정의 비밀번호 발급·재설정·초대 UX
- 다중 조직, 세분화된 관리자 권한, 감사 로그 UI

이 범위 제외 항목이 필요해지면, 기존 응답 의미를 바꾸지 않는 추가 계약 버전으로 정의한다.

## 11. 프론트엔드 인계 체크리스트

- [ ] 환경별 API 기본 URL을 설정한다.
- [ ] `daroli-admin`의 `NEXT_PUBLIC_API_URL`과 로컬 API의 `WEB_ORIGIN=http://localhost:8081,http://localhost:3000`을 설정한다.
- [ ] 모든 관리자 요청에 `credentials: "include"`를 설정한다.
- [ ] `/auth/me`의 역할이 `ADMIN`인지 확인한 뒤 관리자 화면을 표시한다.
- [ ] 목록 화면에 페이지네이션, 빈 상태, 로딩 상태, 오류 상태를 구현한다.
- [ ] 요청 현황 화면에 상태 변경 버튼을 만들지 않는다.
- [ ] 활동일지·출금 반려 UI는 사유 입력을 필수로 한다.
- [ ] 대상자 삭제 버튼은 “보관”으로 안내하고 복구 가능한 동작으로 표현한다.
- [ ] 예산 미설정(`null`)과 금액 `0`을 구분해서 표시한다.
- [ ] 모든 금액을 원화 정수로 표시하고, 모든 시간을 한국 시간으로 표시한다.
- [ ] 오류 메시지 텍스트가 아니라 `code`와 `reason`에 따라 화면 동작을 분기한다.

## 12. 엔드포인트 목록

| 메서드 | 경로 | 상태 |
| --- | --- | --- |
| `GET` | `/admin/dashboard/budget` | 계약됨, 미구현 |
| `GET` | `/admin/dashboard/helpers` | 계약됨, 미구현 |
| `GET` | `/admin/dashboard/recipients` | 계약됨, 미구현 |
| `GET` | `/admin/requests` | 계약됨, 미구현 |
| `GET` | `/admin/requests/:requestId` | 계약됨, 미구현 |
| `POST` | `/admin/recipients/:recipientId/requests` | 계약됨, 미구현 |
| `GET` | `/admin/activity-logs` | 계약됨, 미구현 |
| `GET` | `/admin/activity-logs/:activityLogId` | 계약됨, 미구현 |
| `POST` | `/admin/activity-logs/:activityLogId/approve` | 계약됨, 미구현 |
| `POST` | `/admin/activity-logs/:activityLogId/reject` | 계약됨, 미구현 |
| `GET` | `/admin/recipients` | 계약됨, 미구현 |
| `POST` | `/admin/recipients` | 계약됨, 미구현 |
| `GET` | `/admin/recipients/:recipientId` | 계약됨, 미구현 |
| `PATCH` | `/admin/recipients/:recipientId` | 계약됨, 미구현 |
| `POST` | `/admin/recipients/:recipientId/archive` | 계약됨, 미구현 |
| `POST` | `/admin/recipients/:recipientId/restore` | 계약됨, 미구현 |
| `POST` | `/admin/recipients/:recipientId/assign-helper` | 계약됨, 미구현 |
| `POST` | `/admin/recipients/:recipientId/unassign-helper` | 계약됨, 미구현 |
| `GET` | `/admin/helpers` | 계약됨, 미구현 |
| `POST` | `/admin/helpers` | 계약됨, 미구현 |
| `GET` | `/admin/helpers/:helperId` | 계약됨, 미구현 |
| `PATCH` | `/admin/helpers/:helperId` | 계약됨, 미구현 |
| `POST` | `/admin/helpers/:helperId/complete-education` | 계약됨, 미구현 |
| `POST` | `/admin/helpers/:helperId/activate` | 계약됨, 미구현 |
| `POST` | `/admin/helpers/:helperId/deactivate` | 계약됨, 미구현 |
| `GET` | `/admin/settlements` | 계약됨, 미구현 |
| `POST` | `/admin/settlements/calculate` | 계약됨, 미구현 |
| `GET` | `/admin/settlements/:settlementId` | 계약됨, 미구현 |
| `POST` | `/admin/settlements/:settlementId/approve` | 계약됨, 미구현 |
| `POST` | `/admin/settlements/:settlementId/cancel` | 계약됨, 미구현 |
| `GET` | `/admin/withdrawals` | 계약됨, 미구현 |
| `GET` | `/admin/withdrawals/:withdrawalId` | 계약됨, 미구현 |
| `POST` | `/admin/withdrawals/:withdrawalId/mark-paid` | 계약됨, 미구현 |
| `POST` | `/admin/withdrawals/:withdrawalId/reject` | 계약됨, 미구현 |
| `GET` | `/admin/settings` | 계약됨, 미구현 |
| `PUT` | `/admin/settings` | 계약됨, 미구현 |
