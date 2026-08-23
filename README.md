# Darori Phase 1

Darori uses one PostgreSQL database and one Fastify API for `ADMIN`, `HELPER`, and `REQUESTER`. The helper/requester experience is one Expo Router application targeting web, iOS, and Android. The separate admin frontend can later consume the same API and database; it is intentionally not part of this repository phase.

```text
Expo iOS / Android / Web ── HTTPS ── Fastify API ── Prisma ── PostgreSQL
Separate Admin Web ──────── HTTPS ───────┘
```

## Workspace

```text
apps/client       Expo / React Native / Web
apps/api          Fastify API and Prisma schema
packages/contracts  Shared public Zod API contracts
```

The app deliberately has no Redis, event bus, microservices, marketplace matching, withdrawal flow, voice/AI, telephony, push notifications, or admin UI in Phase 1.

## Requirements

- Node.js 22.12 or newer
- pnpm 10.30 or newer
- Docker Desktop (for local PostgreSQL)
- Xcode for an iOS simulator and Android Studio for an Android emulator when testing native targets

## Local setup

```bash
cp .env.example .env
pnpm install
pnpm db:up
pnpm db:migrate
pnpm db:seed
pnpm dev
```

The API listens on `http://localhost:4000`; Expo starts on its normal development port (web is usually `http://localhost:8081`). The root `.env` is loaded by Prisma, the API, Docker Compose, and Expo config.

If another local PostgreSQL already uses port 5432, edit `.env` as follows before `pnpm db:up`:

```dotenv
POSTGRES_PORT=5433
DATABASE_URL="postgresql://darori:darori_dev@localhost:5433/darori?schema=public"
```

Useful individual commands:

```bash
pnpm dev:api
pnpm dev:client
pnpm test
pnpm typecheck
pnpm --filter api build
pnpm --filter client export:web
pnpm db:migrate:deploy
pnpm db:down
```

For a physical phone, set `EXPO_PUBLIC_API_URL` to a LAN-reachable API address rather than `localhost`. Start Android with `pnpm --filter client android` and iOS with `pnpm --filter client ios`.

## Development-only demo accounts

All seeded accounts use the value of `SEED_DEMO_PASSWORD` (the example value is `dev-password-only`). These credentials must never be reused in production.

| Role | Email |
| --- | --- |
| Admin | `admin@example.com` |
| Active helper | `helper@example.com` |
| Requester | `requester@example.com` |

The seed also creates one child and one elderly recipient owned by the requester, one active child/helper assignment, and one assigned `REQUESTED` help request.

## Authentication behavior

- Passwords are bcrypt hashes.
- Session tokens contain 32 random bytes; only their SHA-256 hashes are stored.
- Web receives an HttpOnly, `SameSite=Lax` cookie and sends requests with credentials.
- Native receives the opaque token only when it sends `X-Darori-Platform: native`, stores it in SecureStore, and uses a bearer header.
- `GET /auth/me` restores identity; `POST /auth/logout` revokes the current database session.
- Admin logins route to a message explaining that the dashboard is separate.

## API routes in Phase 1

```text
GET  /health
POST /auth/login
GET  /auth/me
POST /auth/logout
```

The `/users`, `/recipients`, and `/requests` module boundaries exist for the next phase. Request endpoints and UI are not implemented until auth is stable. API errors use this shape:

```json
{
  "error": {
    "code": "UNAUTHENTICATED",
    "message": "Authentication is required."
  }
}
```

## Migration and source-owned TODOs

The initial migration is `20260818133000_init`. It includes a partial unique index that permits at most one active care assignment per recipient.

- `kr.co.darori.app` is isolated in `apps/client/app.config.ts` and marked `TODO_PM_CONFIRM` before store release.
- The public helper application is a visible “준비 중” item; requester self-signup is not invented.
- Region/profile/request transition policy must be enforced when the corresponding write endpoints are added.
- Monthly settlement records exist in the schema, but no withdrawal submission behavior exists.
