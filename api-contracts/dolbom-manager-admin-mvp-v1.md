# 다로리 운영 관리자 API 계약서

**시범 운영 개정일:** 2026-12-13 (1.1.0 초안 대체)

**대상:** `daroli-admin` 운영 담당자와 `dolbom-service` 개발팀

**API 형식:** 공용 Fastify 백엔드를 사용하는 HTTPS JSON API

## 1. 계약 상태

이 문서는 PostgreSQL을 연결한 [관리자 API](../apps/api/src/modules/admin/admin-routes.ts)의 구현 기준이다. 운영 서버 배포 여부는 별도로 확인한다. 요청·응답의 정확한 형식은 [공용 스키마](../packages/contracts/src/index.ts)를 따른다. 화면에서는 `lib/data`의 `db`를 통해서만 API를 사용한다.

`GET /health`, `POST /auth/login`, `GET /auth/me`, `POST /auth/logout` 및 가정에 공개하는 정보는 [요청자·매니저 계약서](requester-helper-mvp-v1.md)를 참고한다. 운영 담당자(`ADMIN`)와 현장 돌봄매니저(`HELPER`)는 서로 다른 역할이다.

## 2. 기본 URL, 전송, 인증

로컬 API 기본 URL은 다음과 같다.

```text
http://localhost:4000
```

경로는 Fastify 기준이다. 로컬에서는 `NEXT_PUBLIC_API_URL`을 사용한다. `*.onrender.com`의 관리자 웹에서는 같은 출처의 `/api`를 통해 요청하고 Next가 빌드 시 지정한 `INTERNAL_API_URL`로 전달한다. `NEXT_PUBLIC_USE_REAL_API=true`로 빌드한다. 응답은 `Cache-Control: no-store`다.

모든 JSON 요청은 다음 헤더를 사용한다.

```http
Content-Type: application/json
Accept: application/json
```

웹 관리자 프론트엔드는 서버가 설정한 HttpOnly `darori_session` 쿠키를 사용한다. 로컬은 `SameSite=Lax`, HTTPS 환경은 `COOKIE_SECURE=true`로 `SameSite=None; Secure; Partitioned`를 적용한다. 인증이 필요한 모든 요청에 `credentials: "include"`를 설정한다.

```ts
fetch(`${API_URL}/admin/requests`, {
  credentials: "include"
});
```

프론트엔드 JavaScript는 세션 쿠키를 읽거나 저장해서는 안 된다. 네이티브 클라이언트가 관리자를 지원할 경우에는 기존 계약과 동일하게 `Authorization: Bearer <sessionToken>`을 사용한다.

관리자 웹은 화면 진입 시 `GET /auth/me`로 세션과 역할을 확인한다. `ADMIN`이 아니거나 업무 도중 `/admin/*`에서 `401` 또는 `403`을 받으면 업무 화면을 닫고 로그인 화면으로 이동한다. 로컬 개발 시 API의 `WEB_ORIGIN`에는 `http://localhost:3000`을 포함해야 한다.

### 2.1 관리자 화면 용어 매핑

`daroli-admin` 화면에서 쓰는 **매니저(manager)** 는 API의 **헬퍼(helper)** 와 같은 사람이다. 화면의 **지급(payout)** 은 API의 **출금(withdrawal)** 이다. 이 용어 차이는 프론트엔드 `DataSource` 어댑터에서만 변환하며, API 경로와 응답은 모두 `helper`, `withdrawal`을 사용한다.

## 3. 권한 및 도메인 규칙

### 3.1 관리자 권한

- 모든 `/admin/*` 경로는 인증된 `ADMIN` 역할만 사용할 수 있다.
- `REQUESTER` 또는 `HELPER`가 접근하면 `403 FORBIDDEN`을 반환한다.
- `ADMIN`은 대상자, 매니저, 요청, 제출된 활동일지, 정산 및 출금 요청을 조회할 수 있다. 매니저의 초안과 가정·매니저 간 메시지는 열람할 수 없다.
- 비밀번호 해시, 세션 토큰·해시 등 인증 비밀값은 어떤 관리자 응답에도 포함하지 않는다.

### 3.2 대상자와 계정

- **대상자(recipient)** 는 실제 돌봄을 받는 사람이다.
- 대상자는 직접 디지털 서비스를 쓰는 계정과 연결될 수 있지만, 전화로 등록되는 대상자는 로그인 자격 증명 없이 서비스 프로필만 가질 수 있다.
- 관리자 수동 등록은 가짜 이메일이나 임시 비밀번호를 만들지 않는다.
- 한 대상자에 지정 요청자 한 명만 연결한다. 한 요청자가 여러 대상자를 관리할 수 있다. 전화만으로 계정을 연결할 수 없다(7.4절).
- 대상자는 동시에 하나의 활성 매니저 배정만 가질 수 있다.
- 대상자 삭제 UI는 실제 데이터 삭제가 아니라 **보관(archive)** 이다. 보관된 대상자는 일반 목록에서 숨기고 신규 요청·신규 배정을 막지만 과거 요청, 활동일지, 정산 이력은 보존한다.
- 대상자는 선택적 `phone` 연락처를 가질 수 있다. `CHILD` 대상자는 선택적 정수 `age`(0~17)를 가질 수 있으며, `ELDERLY` 대상자의 `age`는 항상 `null`이다.

### 3.3 요청, 일지, 정산 흐름

```text
접수: REQUESTED -> CONFIRMED 또는 REQUESTED -> PROPOSED -> CONFIRMED
취소: REQUESTED 또는 PROPOSED -> CANCELLED
완료: CONFIRMED -> COMPLETED
일지: (DRAFT) -> PENDING_REVIEW -> APPROVED 또는 REJECTED -> 수정 후 재제출
정산: 승인 일지 집계 -> PENDING -> APPROVED -> 잔액 반영
출금: 기존 REQUESTED 건 -> PAID 또는 REJECTED
```

규칙:

- 관리자는 전화 접수 등으로 대상자를 대신해 정상적인 `REQUESTED` 요청을 생성할 수 있다.
- 전화 접수 건만 통화 후 제안 시간 확정 또는 확정 전 취소를 기록한다(7.2절). 관리자는 상태를 임의로 덮어쓰거나 매니저 대신 완료 처리할 수 없다.
- 활동일지는 `PENDING_REVIEW` 상태에서만 승인 또는 반려할 수 있다. 반려 사유는 필수다.
- 승인된 활동일지만 해당 월 정산 산정 대상에 포함된다.
- 정산 재산정은 아직 `PENDING`인 정산만 갱신한다.
- 정산 승인 취소는 취소 후 매니저의 출금 가능 잔액이 음수가 되지 않을 때만 허용한다.
- 출금은 외부 계좌 이체 후 관리자가 결과를 기록하는 운영 절차다. API는 은행 이체를 실행하지 않는다.
- 미해결 업무는 답변 전이라도 `REQUESTED`, `PROPOSED`, `CONFIRMED`인 요청과, `COMPLETED`지만 일지가 없거나 미승인인 건을 포함한다. 이 상태에서 배정 변경·해제나 비활성화를 시도하면 `409 CONFLICT`, `ACTIVE_HELPER_WORK_EXISTS`다. 이전 배정 기록이 누락된 업무도 확인한다.

## 4. 공통 규약

### 4.1 ID, 날짜, 금액

- 공개 ID는 해석하면 안 되는 UUID 문자열이다.
- 날짜·시간은 RFC 3339 UTC 문자열이다. 예: `2026-09-01T05:00:00Z`
- 월 단위 조회는 한국 달력 기준 `YYYY-MM`이다. 수동 일지의 `activityDate`는 시작 시각의 서울 날짜를 UTC 자정으로 표현한 **날짜 키**다. 실제 시작·종료 시각은 `startTime`, `endTime`을 쓴다.
- 프론트엔드는 표시 시 `Asia/Seoul`로 변환한다.
- 모든 금액은 부동소수점이 아닌 정수 원(KRW)이다.

### 4.2 null, 미제공 값, 페이지네이션

- 문서에서 nullable로 표시한 응답 필드는 값이 없을 때 `null`로 반환한다.
- 클라이언트는 문서에 명시한 입력 필드만 보낸다.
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

`cursor`는 불투명한 서버 값이다. 같은 필터로 `nextCursor`가 `null`일 때까지 조회한다. 첫 페이지의 50건만으로 대기 건수나 금액을 계산하면 안 된다.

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
| `INVALID_CREDENTIALS` | 401 | 로그인 정보 불일치 |
| `UNAUTHENTICATED` | 401 | 세션이 없거나 만료·취소됨 |
| `FORBIDDEN` | 403 | 관리자 역할 또는 운영 상태가 아님 |
| `USER_DISABLED` | 403 | 비활성 계정 |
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
- `LINK_CODE_INVALID` / `CONTACT_CHANGED` (연결 번호가 만료·교체·사용됐거나 연결 대상이 바뀜)
- `INTAKE_KEY_REUSED` (같은 접수 키로 다른 내용 전송)
- `INVALID_REQUEST_TRANSITION` (전화 접수 건이 아니거나 상태·제안 시간이 바뀜)

프론트엔드는 `code`와 선택 필드 `reason`을 기준으로 한국어 안내를 표시한다. `message`는 분기나 오류 화면에 쓰지 않는다. 예상치 못한 오류는 서버 진단 내용 없이 `INTERNAL_ERROR`로 반환한다.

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
- `PAID` (기존 기록 조회용)

정산의 `PAID`와 출금의 `PAID`를 혼동하지 않는다. 현재 지급 결과는 출금 요청에만 기록한다.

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

신규 요청의 `careType`은 `HOSPITAL_RIDE`, `COMPANIONSHIP`, `HOME_HELP`, `MEAL_SUPPORT`, `PICKUP`, `OTHER` 중 하나다. 기존 `GENERAL`, `COMMUNITY`, `EMERGENCY` 요청은 원래 명칭으로 조회한다.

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
  "proposedFor": null,
  "exactTimeRequired": false,
  "recipient": { "id": "a1b2c3d4-0000-4000-8000-000000000001", "name": "최할머니", "region": "청도읍" },
  "helper": { "id": "a1b2c3d4-0000-4000-8000-000000000010", "name": "김도율" },
  "createdBy": "ADMIN",
  "createdAt": "2026-09-01T01:00:00Z"
}
```

`helper`는 미배정이면 `null`이다. `createdBy`는 실제 접수자의 역할이다. `ADMIN`은 전화, `REQUESTER`는 앱, 접수자 정보가 없는 과거 기록은 `null`이다. 계정을 나중에 연결해도 접수 경로는 바뀌지 않는다. `proposedFor`는 목록·상세에 포함하며 접수 응답에서는 생략될 수 있다.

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
  "gpsDistanceMeters": null,
  "gpsStart": null,
  "gpsEnd": null,
  "isManual": true,
  "photos": [],
  "helper": { "id": "a1b2c3d4-0000-4000-8000-000000000010", "name": "김도율" },
  "recipient": { "id": "a1b2c3d4-0000-4000-8000-000000000001", "name": "최할머니", "type": "ELDERLY", "region": "청도읍" },
  "requestId": "a1b2c3d4-0000-4000-8000-000000000099",
  "reviewNote": null,
  "createdAt": "2026-08-13T02:55:00Z",
  "submittedAt": "2026-08-13T03:00:00Z",
  "reviewedAt": null
}
```

수동 완료는 `isManual: true`이며 GPS 필드는 `null`이다. 기존 GPS 지점은 `{ lat, lng, at }`일 수 있다. 사진 열람용 임시 URL 발급은 아직 지원하지 않아 `photos: []`를 반환한다. 기존 사진은 삭제하지 않으며 저장소 키를 URL로 노출하지 않는다.

### 6.5 `Settlement`

```json
{
  "id": "a1b2c3d4-0000-4000-8000-000000000300",
  "month": "2026-08",
  "helper": { "id": "a1b2c3d4-0000-4000-8000-000000000010", "name": "김도율" },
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
  "helper": { "id": "a1b2c3d4-0000-4000-8000-000000000010", "name": "김도율" },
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
  "estimatedMonthlyActivityCost": 40000,
  "overall": {
    "totalBudget": 20000000,
    "paidWithdrawalAmount": 15000,
    "approvedUnpaidSettlementAmount": 5000,
    "pendingSettlementAmount": 0,
    "usageRate": 0.001,
    "remainingBudget": 19980000,
    "averageActivityPayment": 7500,
    "estimatedRemainingActivityCount": 1998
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

`monthly`만 선택 월의 정산액이다. `overall`과 검토 대기 건수는 전체 기간 기준이다. `/payments`에서는 다음 금액을 구분한다.

| 화면 | API 기준 |
| --- | --- |
| 지급 완료액 | `overall.paidWithdrawalAmount` = `PAID` 출금 합계 |
| 정산 필요 | `overall.approvedUnpaidSettlementAmount` = 승인 정산액에서 신청 중·지급 완료 출금액을 뺀 금액(최소 0원) |
| 승인 대기 예상액 | `estimatedMonthlyActivityCost` = 전체 `PENDING_REVIEW` 건수 × 현재 `activityUnitPrice`. 단가가 없으면 `null` |
| 출금 신청 대기 | `GET /admin/withdrawals?status=REQUESTED`의 예약 내역. 지급 완료액에 포함하지 않는다. |

`pendingSettlementAmount`는 이미 산정한 `PENDING` 정산액으로, 일지 검토 대기 예상액과 다르다. 예산 사용률과 잔여 예산은 승인 정산액 기준이다.

#### `GET /admin/dashboard/helpers`

활성 매니저 수, 지급 현황 및 지역별 통계를 반환한다. `assignedHelperCount`는 한 지역에서 여러 대상자를 맡아도 한 명으로 센다. 비활성 프로필이라도 지급 이력을 버리지 않는다.

인증: `ADMIN`
쿼리: `month` 선택

성공 `200 OK`의 핵심 필드:

```json
{
  "month": "2026-08",
  "activeHelperCount": 1,
  "helperPayments": [
    {
      "id": "a1b2c3d4-0000-4000-8000-000000000010",
      "name": "김도율",
      "email": "doyul@example.com",
      "phone": "010-0000-0000",
      "status": "ACTIVE",
      "residenceRegion": "청도읍",
      "serviceRegions": ["청도읍"],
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
  ],
  "regions": [
    {
      "region": "청도읍",
      "activeHelperCount": 1,
      "assignedHelperCount": 1,
      "recipientCount": 2,
      "monthlyActivityCount": 2,
      "isUnderstaffed": false
    }
  ]
}
```

#### `GET /admin/dashboard/recipients`

보관되지 않은 대상자 수, 최근 6개월 일지 추이 및 지역별 돌봄 수요를 반환한다. 두 대시보드의 지역별 `monthlyActivityCount`는 `APPROVED`만 센다. `monthlyActivity.total`과 `submitted`는 초안을 제외한 제출 건수, `approved`는 그중 승인 건수다.

인증: `ADMIN`
쿼리: `month` 선택

`isUnderstaffed`는 대상자가 있으면서 활성 매니저가 없거나, 활성 매니저 1명당 대상자가 3명 이상인 지역에서 `true`다.

```json
{
  "month": "2026-08",
  "recipientCounts": { "total": 4, "elderly": 2, "child": 2 },
  "monthlyActivity": { "total": 2, "submitted": 2, "approved": 2 },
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
| `from` / `to` | RFC 3339 UTC | 희망 일시 범위(양 끝 포함), 선택. 서울 기준 월 검색 시 시작과 마지막 밀리초를 UTC로 변환 |
| `limit` / `cursor` | 공통 규약 | 선택 |

성공 `200 OK`: `AdminRequestListItem`의 페이지네이션 목록.

#### `GET /admin/requests/:requestId`

요청 현황 상세를 반환한다. 요청 상태를 수정하는 필드는 제공하지 않는다.

인증: `ADMIN`
성공 `200 OK`: `AdminRequestListItem`에 `notes`, `proposedFor`, `confirmedFor`, `cancelledAt`, `completedAt`, `updatedAt`을 더한 객체.

#### `POST /admin/recipients/:recipientId/requests`

전화로 받은 요청을 등록한다. 요청자 로그인과 활성 배정이 없어도 접수할 수 있다.

인증: `ADMIN`

필수 헤더: `Idempotency-Key: <UUID>`. 한 통의 접수에 한 키를 발급하고 응답이 불분명하면 **같은 계정·같은 키·같은 내용**으로 재시도한다. 누락·잘못된 형식은 `400 VALIDATION_ERROR`다.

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

신규 건은 `REQUESTED`다. `careType`과 `requestedFor`는 필수, `exactTimeRequired`는 기본 `false`, `notes`는 생략 또는 `null`이 가능하며 입력 시 앞뒤 공백을 제외하고 1~1,000자다. 매니저·요청자·접수자 ID와 상태는 받지 않는다. `recordedByUserId`에는 로그인한 관리자를, `requesterUserId`에는 연결된 요청자를 기록한다. 연결 전에는 `null`이며 운영자 계정을 대신 넣지 않는다. 해당 대상자의 활동 중인 담당 매니저만 연결한다.

동일한 재시도는 기존 ID와 현재 상태를 `201`로 반환한다. 같은 접수자·키로 대상자, 유형, 시간, 고정 여부, 정규화한 메모가 다르면 `409 INTAKE_KEY_REUSED`다. 다른 관리자나 새 키는 별도 접수이므로 화면을 닫고 다시 접수하기 전에 요청 현황을 확인한다.

#### `POST /admin/requests/:requestId/confirm-time`

`GET /admin/requests?recipientId=<UUID>&status=PROPOSED,REQUESTED`의 모든 페이지에서 `createdBy: "ADMIN"`만 통화 목록에 표시한다. 계정 연결 이후에도 **전화 접수 건**이면 가능하다. 제안 시간에 동의한다는 답을 들은 뒤 다음과 같이 전송한다.

```json
{ "proposedFor": "2026-09-03T08:00:00.000Z", "confirmedByPhone": true }
```

현재 `PROPOSED`이며 담당 배정이 유효하고 제안 시각이 같아야 `CONFIRMED`가 된다. 서버에 `confirmedFor`와 실제 처리자 `confirmedByUserId`를 기록한다.

#### `POST /admin/requests/:requestId/cancel`

통화로 취소 의사를 확인한 뒤 `{ "confirmedByPhone": true }`를 보낸다. `REQUESTED` 또는 `PROPOSED`에서만 `CANCELLED`가 되며 `cancelledAt`, `cancelledByUserId`를 기록한다.

두 경로 모두 성공 시 `200`과 갱신된 요청 상세를 반환한다. 통화 확인 누락·`false`는 `400`, 앱 접수·접수자 미상·상태 충돌·제안 불일치는 `409 INVALID_REQUEST_TRANSITION`이다. 처리자 ID는 인증 정보로 정하며 요청자를 바꾸지 않는다. 전화를 받지 않았으면 처리하지 않는다.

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

성공 `200 OK`: `AdminActivityLog`의 페이지네이션 목록. 초안은 `status=DRAFT`를 지정해도 보이지 않는다.

#### `GET /admin/activity-logs/:activityLogId`

대상자·매니저, 활동 내용 및 검토 정보를 반환한다. 초안은 `404 NOT_FOUND`다.

인증: `ADMIN`
성공 `200 OK`: `AdminActivityLog`.

#### `POST /admin/activity-logs/:activityLogId/approve`

`PENDING_REVIEW` 활동일지를 승인한다.

인증: `ADMIN`
요청 body: 없음
성공 `200 OK`: 갱신된 `AdminActivityLog`.

승인 시 `status`는 `APPROVED`가 되고 `reviewedAt`이 설정된다. 이미 승인·반려·초안 상태라면 `409 CONFLICT`, `ACTIVITY_LOG_NOT_REVIEWABLE`을 반환한다.

승인된 일지에서 가정에 전달하는 값은 `approvedActivity`의 `startTime`, `endTime`, `activityType`뿐이다. 내용, 장소, 인원, 메모, 반려 사유, 증빙, 검토 상태는 공유하지 않는다. 일지 승인은 정산 승인이 아니다.

#### `POST /admin/activity-logs/:activityLogId/reject`

`PENDING_REVIEW` 활동일지를 반려한다.

인증: `ADMIN`

```json
{ "reason": "실제 활동 유형을 확인해 주세요." }
```

`reason`은 앞뒤 공백을 제외하고 1~500자여야 한다. 성공 `200 OK`에 `REJECTED`와 `reviewNote`를 포함한 `AdminActivityLog`를 반환한다. 매니저가 해당 일지를 수정해 같은 ID로 재제출하면 `PENDING_REVIEW`가 된다. 한 건에 동시에 여러 검토가 들어오면 한 번만 반영한다.

### 7.4 대상자 관리

#### `GET /admin/recipients`

대상자를 검색·필터링한다.

인증: `ADMIN`

| 쿼리 | 설명 |
| --- | --- |
| `search` | 이름, 지역, 매니저명 검색 |
| `region` | 읍·면 이름과 정확히 일치. 다른 필터와 함께 적용 |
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

`name`, `type`, `region`은 필수다. `region`은 읍·면 이름(1~50자)을 쓴다. `age`는 `CHILD`일 때만 0~17 정수로 허용하며, `phone`은 선택이다. 성공 `201 Created`: `AdminRecipientSummary`. 등록과 담당자 배정은 별도 요청이므로 배정에 실패했다면 먼저 기존 대상자를 찾아 다시 배정한다.

#### `GET /admin/recipients/:recipientId`

대상자의 상세 주소, 돌봄 필요사항, 계정 연결 상태 및 활성 배정 정보를 반환한다.

인증: `ADMIN`
성공 `200 OK`: `AdminRecipientSummary`에 활성 `assignment`(`{ id, helperId, status, activeFrom, activeTo, createdAt }` 또는 `null`)를 더한 객체.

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

활성 배정이 있으면 `409 ACTIVE_HELPER_ASSIGNMENT_EXISTS`, 미해결 업무가 있으면 `409 ACTIVE_HELPER_WORK_EXISTS`다. 자동으로 배정을 종료하거나 요청·정산 이력을 삭제하지 않는다.

#### `POST /admin/recipients/:recipientId/restore`

보관된 대상자를 다시 운영 목록에 표시한다.

인증: `ADMIN`
성공 `200 OK`: `isArchived: false`인 대상자.

#### `POST /admin/recipients/:recipientId/link-requester`

운영자가 대면으로 지정 연락처와 대상자의 관계를 확인한다. 요청자가 `POST /recipients/link-code`로 발급받아 현장에서 제시한 9자리 번호를 문자열로 입력한다.

```json
{ "code": "003456789", "verifiedInPerson": true }
```

번호는 10분 동안 한 번만 사용할 수 있다. 재발급하면 이전 번호는 무효다. 누락·전화 확인은 `400`, 유효하지 않은 번호는 `409 LINK_CODE_INVALID`, 이미 연결된 대상자는 `409 CONTACT_CHANGED`다. 성공 `200`은 `account: { isLinked: true, userId }`를 포함한 대상자 상세다. 같은 대상자에게 관리자가 접수한 `requesterUserId: null` 건만 함께 연결한다. 다른 연락처의 요청·메시지나 접수자 미상 기록은 넘기지 않는다.

#### `POST /admin/recipients/:recipientId/unlink-requester`

`{ "userId": "<현재 연결된 요청자 UUID>" }`를 보낸다. 다르면 `409 CONTACT_CHANGED`다. 성공 `200`은 `account: { isLinked: false }`인 대상자 상세다. 과거 요청의 소유자는 유지하되 연결이 해제된 사용자는 더 이상 조회할 수 없다.

#### `POST /admin/recipients/:recipientId/assign-helper`

대상자에게 하나의 활성 매니저를 배정한다.

인증: `ADMIN`

```json
{
  "helperId": "a1b2c3d4-0000-4000-8000-000000000010",
  "activeFrom": "2026-09-01T00:00:00Z"
}
```

`helperId`는 `ACTIVE`인 매니저 **프로필** ID다. 로그인 ID가 아니다. `activeFrom`은 생략 시 현재 시각이다. 최초 배정 시 담당자가 없고 메시지도 없는 `REQUESTED` 전화 건은 해당 매니저에게 연결된다.

교체할 때는 `{ "helperId": "<새 프로필 UUID>", "previousHelperId": "<화면을 열 때 본 기존 프로필 UUID>" }`로 한 번에 요청한다. 기존 배정이 없을 때만 `previousHelperId`를 생략한다. 같은 매니저로 다시 요청하면 기존 배정을 유지한다. 다른 매니저로 변경된 경우 `409 ACTIVE_HELPER_ASSIGNMENT_EXISTS`를 반환한다. 새 담당자가 부적격이면 `409 HELPER_NOT_ELIGIBLE`이다. 성공 `200 OK`: 갱신된 대상자 상세.

#### `POST /admin/recipients/:recipientId/unassign-helper`

현재 활성 배정을 종료한다.

인증: `ADMIN`

```json
{
  "previousHelperId": "a1b2c3d4-0000-4000-8000-000000000010",
  "activeTo": "2026-09-01T00:00:00Z"
}
```

`previousHelperId` 필수, `activeTo` 선택. 기존 ID가 없으면 `400`, 현재 배정과 다르면 `409`다. 교체·해제 모두 미해결 업무가 있으면 차단한다(3.3절). 충돌 시 새로 조회해 담당자가 다시 판단해야 한다. 최신 ID를 자동으로 덮어 넣어 재시도하지 않는다. 성공 `200 OK`: 담당 매니저가 `null`인 대상자 상세.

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

성공 `200 OK`: `AdminHelperSummary`의 페이지네이션 목록과 필터에 맞는 전체 합계 `summary` 객체. `monthlyActivityCount`와 `lifetimeActivityCount`는 승인 일지만 센다. `withdrawableBalance`는 승인 정산 합계에서 `REQUESTED` 및 `PAID` 출금을 차감한 금액이다.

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
성공 `200 OK`: `AdminHelperSummary`. 선택 쿼리 `month`는 활동 건수의 기준 월이다.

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

`reason`은 선택이며 제공 시 1~500자다. 활성 배정이나 미해결 업무가 있으면 `409 ACTIVE_HELPER_WORK_EXISTS`다. 비활성화해도 지급 이력은 유지한다.

### 7.6 활동비 정산 및 출금

#### `GET /admin/settlements`

월별 매니저 활동비 정산 목록을 반환한다.

인증: `ADMIN`

| 쿼리 | 설명 |
| --- | --- |
| `month` | `YYYY-MM`, 필수 |
| `status` | `PENDING`, `APPROVED`, `CANCELLED`, `PAID`; 선택 |
| `helperId` | 선택 |
| `limit` / `cursor` | 공통 규약 |

성공 `200 OK`: `items`, `pageInfo`, `summary: { totalAmount, helperCount, pendingAmount, approvedAmount }`. `totalAmount`는 필터에 맞는 모든 상태의 합계로 잔액과 다르다.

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
  "createdCount": 1,
  "updatedPendingCount": 0,
  "skippedApprovedCount": 0,
  "settlements": [
    {
      "id": "a1b2c3d4-0000-4000-8000-000000000300",
      "month": "2026-08",
      "helper": { "id": "a1b2c3d4-0000-4000-8000-000000000010", "name": "김도율" },
      "activityCount": 2,
      "unitPrice": 10000,
      "amount": 20000,
      "status": "PENDING",
      "approvedAt": null,
      "createdAt": "2026-09-01T00:00:00Z",
      "updatedAt": "2026-09-01T00:00:00Z"
    }
  ]
}
```

활동 단가가 없으면 `409 BUDGET_NOT_CONFIGURED`다. 매니저·월별 한 건으로 승인 일지 수에 현재 단가를 곱한다. 같은 달 재산정은 `PENDING`만 같은 ID로 갱신한다. `APPROVED`, `PAID`, `CANCELLED`는 유지하며 `skippedApprovedCount`에 포함한다. 일지 두 건, 단가 10,000원이면 정산 한 건 20,000원으로, 잔액 적립이나 송금은 일어나지 않는다.

#### `GET /admin/settlements/:settlementId`

매니저, 활동 건수, 단가, 산정 금액과 승인 시간을 반환한다.

인증: `ADMIN`
성공 `200 OK`: `Settlement`.

#### `POST /admin/settlements/:settlementId/approve`

`PENDING` 정산을 승인하고 해당 금액을 매니저 출금 가능 잔액에 반영한다.

인증: `ADMIN`
요청 body: 없음
성공 `200 OK`: `status: "APPROVED"`인 `Settlement`. 이미 처리된 건은 `409 SETTLEMENT_NOT_PENDING`이다.

#### `POST /admin/settlements/:settlementId/cancel`

승인한 정산을 취소한다.

인증: `ADMIN`
요청 body: 없음
성공 `200 OK`: `status: "CANCELLED"`인 `Settlement`.

`APPROVED`만 취소할 수 있다. 다른 달을 포함한 같은 매니저의 승인액에서 신청 중·지급 완료 출금을 뺀 잔액이 음수가 되면 `409 SETTLEMENT_REVERSAL_WOULD_NEGATE_BALANCE`다. 취소된 정산은 재산정으로 되살리지 않는다.

#### `GET /admin/withdrawals`

매니저 출금 요청 목록을 반환한다.

인증: `ADMIN`

| 쿼리 | 설명 |
| --- | --- |
| `month` | 요청일 기준 `YYYY-MM`, 선택 |
| `status` | `REQUESTED`, `PAID`, `REJECTED`; 선택 |
| `helperId` | 선택 |
| `limit` / `cursor` | 공통 규약 |

성공 `200 OK`: `Withdrawal`의 페이지네이션 목록. `requestedAt` 내림차순, 같은 시각이면 ID 내림차순이다. 월 필터는 지급일이 아니라 **서울 기준 신청일**을 사용한다. 예: `2027-01`은 `2026-12-31T15:00:00Z` 이상 `2027-01-31T15:00:00Z` 미만이다.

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

지급 완료·반려 모두 현재 `REQUESTED`일 때만 한 번 처리한다. 중복 또는 동시 처리에서 먼저 확정된 결과를 덮어쓰지 않고 `409 WITHDRAWAL_NOT_REQUESTED`를 반환한다. 지급하면 예약액이 지급액으로 바뀌고, 반려하면 예약을 푼다. **이 API에는 신규 출금 신청과 은행 송금 기능이 없다.**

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

세 필드를 모두 보낸다. `activityUnitPrice`는 양의 정수, 예산은 0 이상 정수 또는 `null`이다. 저장값 `0`과 미설정 `null`을 구분하되 월 예산이 0원이면 설정 안내를 표시한다. 성공 `200 OK`: 갱신된 설정.

## 8. 화면 매핑

| PDF 관리자 화면 | API |
| --- | --- |
| 대시보드: 예산 | `GET /admin/dashboard/budget` |
| 대시보드: 매니저 | `GET /admin/dashboard/helpers` |
| 대시보드: 돌봄 수요자 | `GET /admin/dashboard/recipients` |
| 요청 현황 | `GET /admin/requests`, `GET /admin/requests/:requestId` |
| 일지 검토 | `/admin/activity-logs` 목록·상세·승인·반려 |
| 대상자 관리 | `/admin/recipients` 목록·등록·수정·보관·복구·배정, 전화 접수·계정 연결 및 `/admin/requests` 통화 처리 |
| 매니저 관리 | `/admin/helpers` 목록·등록·수정·교육·활성화·비활성화 |
| 활동비 관리 | `/admin/settlements`, `/admin/withdrawals` |
| 시스템 설정 | `GET` / `PUT /admin/settings` |

## 9. 기존 데이터 전환

[실행 안내](../README.md)에 따라 먼저 백업과 복구를 확인한다. 배정·요청·일지·정산의 `helperId`는 매니저 프로필 ID다. 기존 일지의 로그인 ID를 프로필 ID로 변환할 수 없는 경우 임의로 대상을 고르지 않는다. 이전 요청에 접수자가 기록되지 않았다면 `createdBy: null`로 남기며 운영자 계정을 가족으로 간주하지 않는다.

## 10. 명시적 범위 제외

- 출금 신규 신청, 은행 또는 결제 서비스와의 실제 송금 연동
- 사진 업로드·열람과 GPS 자동 인증
- 관리자에 의한 기존 요청 상태 강제 변경
- 관리자에 의한 요청자·매니저 메시지 대화 내용 열람
- 지도 경계(GeoJSON) 자체의 API 제공
- 대상자 또는 매니저 계정의 비밀번호 발급·재설정·초대 UX
- 다중 조직, 세분화된 관리자 권한, 감사 로그 UI

이 범위 제외 항목이 필요해지면, 기존 응답 의미를 바꾸지 않는 추가 계약 버전으로 정의한다.

## 11. 프론트엔드 인계 체크리스트

- [ ] 환경별 API 기본 URL을 설정한다.
- [ ] `NEXT_PUBLIC_USE_REAL_API=true`로 빌드하고 API의 `WEB_ORIGIN`에 관리자 웹과 가정용 웹의 정확한 출처를 지정한다.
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

모두 `ADMIN` 전용이다. 가정·매니저 앱은 이 경로를 사용하지 않는다.

| 메서드 | 경로 | 용도 |
| --- | --- | --- |
| `GET` | `/admin/dashboard/budget` | 예산 및 검토 대기 예상액 |
| `GET` | `/admin/dashboard/helpers` | 매니저 현황 |
| `GET` | `/admin/dashboard/recipients` | 대상자 및 활동 추이 |
| `GET` | `/admin/requests` | 요청 현황 |
| `GET` | `/admin/requests/:requestId` | 요청 상세 |
| `POST` | `/admin/recipients/:recipientId/requests` | 전화 접수 |
| `POST` | `/admin/requests/:requestId/confirm-time` | 통화 후 시간 확정 |
| `POST` | `/admin/requests/:requestId/cancel` | 통화 후 취소 |
| `GET` | `/admin/activity-logs` | 검토 목록 |
| `GET` | `/admin/activity-logs/:activityLogId` | 일지 상세 |
| `POST` | `/admin/activity-logs/:activityLogId/approve` | 일지 승인 |
| `POST` | `/admin/activity-logs/:activityLogId/reject` | 일지 반려 |
| `GET`, `POST` | `/admin/recipients` | 대상자 목록·등록 |
| `GET`, `PATCH` | `/admin/recipients/:recipientId` | 상세·수정 |
| `POST` | `/admin/recipients/:recipientId/archive` | 보관 |
| `POST` | `/admin/recipients/:recipientId/restore` | 복구 |
| `POST` | `/admin/recipients/:recipientId/link-requester` | 대면 확인 후 연결 |
| `POST` | `/admin/recipients/:recipientId/unlink-requester` | 연결 해제 |
| `POST` | `/admin/recipients/:recipientId/assign-helper` | 담당 매니저 배정·교체 |
| `POST` | `/admin/recipients/:recipientId/unassign-helper` | 배정 해제 |
| `GET`, `POST` | `/admin/helpers` | 매니저 목록·등록 |
| `GET`, `PATCH` | `/admin/helpers/:helperId` | 상세·수정 |
| `POST` | `/admin/helpers/:helperId/complete-education` | 교육 이수 |
| `POST` | `/admin/helpers/:helperId/activate` | 활동 승인 |
| `POST` | `/admin/helpers/:helperId/deactivate` | 비활성화 |
| `GET` | `/admin/settlements` | 월별 정산 |
| `POST` | `/admin/settlements/calculate` | 산정·재산정 |
| `GET` | `/admin/settlements/:settlementId` | 정산 상세 |
| `POST` | `/admin/settlements/:settlementId/approve` | 정산 승인 |
| `POST` | `/admin/settlements/:settlementId/cancel` | 정산 승인 취소 |
| `GET` | `/admin/withdrawals` | 출금 목록 |
| `GET` | `/admin/withdrawals/:withdrawalId` | 출금 상세 |
| `POST` | `/admin/withdrawals/:withdrawalId/mark-paid` | 외부 지급 결과 기록 |
| `POST` | `/admin/withdrawals/:withdrawalId/reject` | 출금 반려 |
| `GET`, `PUT` | `/admin/settings` | 단가·예산 조회 및 저장 |
