# DAROLI | Community care service

The Cheongdo pilot has three independent Git histories. Keep the checkouts side by side. Only `dolbom-service` connects to PostgreSQL. A resident can arrange a visit by phone without an account, an installation or a link.

```text
dolbom-app/       Next.js mobile web: designated contact and assigned care manager
daroli-admin/     Next.js coordinator dashboard: phone intake, review and finance
dolbom-service/   Fastify, Prisma, PostgreSQL, shared Zod schemas and migrations
```

## What runs here

- [Requester and manager API](api-contracts/requester-helper-mvp-v1.md): session, verified contact linking, assigned visits, messages, manual reports and approved family summaries.
- [Coordinator API](api-contracts/dolbom-manager-admin-mvp-v1.md): telephone intake and callbacks, assignments, archiving, individual review, monthly settlements and recording external withdrawal outcomes.
- [Contracts](packages/contracts/src/index.ts) are imported as TypeScript source. The website consumes this local package, not an independently published version. Reinstall in `dolbom-app` when it changes.
- `apps/client` is the earlier Expo authentication prototype, **not** the new booking site. `pnpm dev` starts that prototype plus the API, not the two Next sites. Do not use Expo to verify the visit flow.

The pilot does not handle broadcast matching, recurring series, public signup, helper applications, GPS/photo capture, new withdrawal applications or bank transfers. Use separately provisioned accounts; creating a helper profile alone does not issue a login.

## Requirements

- Node.js 22.19 and pnpm 10.30.0 are the reference versions. Use a runtime with native TypeScript stripping enabled for `node dist/server.js` (the workspace contract exports `.ts`).
- PostgreSQL 16 via Docker Compose or a dedicated local server. `psql` is useful for setup and upgrade checks. No native SDKs are needed for either website.

## Local setup

Run from this repository root. Use a new development database, not a partner or staging database.

```bash
test -f .env || cp .env.example .env
pnpm install --frozen-lockfile
pnpm db:up
docker compose exec db pg_isready -U darori -d darori
```

Wait until PostgreSQL accepts connections, then:

```bash
pnpm --filter api prisma:generate
pnpm db:migrate:deploy
export SEED_DEMO_PASSWORD="$(openssl rand -hex 16)"
pnpm db:seed
pnpm dev:api
```

`GET http://localhost:4000/health` returns `{"status":"ok"}`. This is a process check, not a database check. Confirm login and `/auth/me` as well. The API and Prisma read the root `.env`; shell variables take precedence. Use `pnpm db:migrate` only when authoring migrations on a disposable development database. `pnpm db:down` stops the Compose services without removing the data volume.

Start the other repositories in separate terminals. Use independent browser profiles for each role: cookies are shared across ports on the same hostname.

```bash
# In ../daroli-admin (see docs/RENDER_DEPLOYMENT.md)
npm ci
NEXT_PUBLIC_USE_REAL_API=true NEXT_PUBLIC_API_URL=http://localhost:4000 npm run dev -- -p 3000

# In ../dolbom-app (see its README.md)
pnpm install --frozen-lockfile
INTERNAL_API_URL=http://localhost:4000 pnpm dev -p 3001
```

Open `http://localhost:3000` and `http://localhost:3001`. The office dashboard needs the real adapter for phone intake. Never put a database URL in a frontend variable.

If port 5432 is busy, set both values in `.env` **before** `pnpm db:up`:

```dotenv
POSTGRES_PORT=5433
DATABASE_URL="postgresql://darori:darori_dev@localhost:5433/darori?schema=public"
```

## Development-only demo accounts

Use the same locally generated `SEED_DEMO_PASSWORD` for all three synthetic users. Do not publish it. `pnpm db:seed` upserts accounts, assignments, a sample booking and financial settings. **Never run the seed as a deployment or upgrade step.**

| Role | Local email | Site |
| --- | --- | --- |
| Admin | `admin@example.com` | `daroli-admin` |
| Active helper | `helper@example.com` | `dolbom-app` |
| Requester | `requester@example.com` | `dolbom-app` |

The household has a child with an assigned manager and an elderly recipient without an assignment. The unit price is KRW 10,000. Create a separate synthetic child in the dashboard to rehearse the no-account phone path.

## Verification

The [PostgreSQL tests](apps/api/tests/visits.postgres.test.ts) **skip without `TEST_DATABASE_URL`**. Use a separate, unseeded, local database ending in `_test`. The suite writes synthetic records. The following example assumes the default Compose port; adjust for your instance.

```bash
testdb="daroli_$(date +%s)_test"
docker compose exec -T db createdb -U darori "$testdb"
export TEST_DATABASE_URL="postgresql://darori:darori_dev@localhost:5432/$testdb"
DATABASE_URL="$TEST_DATABASE_URL" pnpm db:migrate:deploy
pnpm --filter api prisma:validate
pnpm -r test
pnpm -r typecheck
pnpm --filter api build
pnpm --filter client export:web
```

The last command is a compatibility check for the Expo prototype. To test both actual sites, follow `dolbom-app/README.md` for the Chromium run on a **different, freshly seeded** database. Confirm one pending settlement after recalculation, not an approval or payment.

## Database rollout

`pnpm db:migrate:deploy` applies committed migrations in order. An empty database needs all four; an installation at `20260830200000_admin_operations` needs the two December migrations. Do not reset an existing database.

1. Rehearse on a restored copy and verify the backup can be restored. Stop concurrent writes for the upgrade. Check existing `ActivityLog.helperId` values **before** applying `20261213070000_assisted_visits`:

   ```sql
   SELECT count(*) AS unmapped_logs
   FROM "ActivityLog" l
   LEFT JOIN "HelperProfile" h ON h."userId" = l."helperId"
   WHERE h."id" IS NULL;
   ```

2. If the result is not zero, stop and reconcile identities with the operator. Never guess by name. `assisted_visits` maps log login IDs to profile IDs and adds single-use linking, nullable request ownership, recorder, confirmation and retry fields. `20261213071600_record_visit_cancellations` adds the cancellation actor.
3. Run `pnpm db:migrate:deploy` then `pnpm --filter api exec prisma migrate status`. Compare before/after booking, log and settlement counts and totals; check a manager with different profile and login IDs. Old rows with no known recorder remain `LEGACY`, not assumed phone calls. Do not infer a family link from a fallback administrator.
4. Verify scoped reads, a phone callback and review on synthetic records before reopening intake. On mismatch stop writes, retain records, use staffed intake and reconcile with the operator. A code rollback alone cannot undo the log ID conversion.

## Render / production-like start

Use the service **repository root**, including its workspace and contracts. Install build tools and the Prisma CLI, not just runtime dependencies. Supply `DATABASE_URL` to Prisma even during generation.

| Stage | Command |
| --- | --- |
| Build | `pnpm install --frozen-lockfile && pnpm --filter api prisma:generate && pnpm --filter api build` |
| Pre-deploy, once per release | `pnpm db:migrate:deploy` |
| Start | `pnpm --filter api start` |
| Health check | `/health` |

If no pre-deploy hook is available, run the migration separately against the intended database before switching traffic. Do not seed or migrate on every instance start.

| Variable | Meaning |
| --- | --- |
| `DATABASE_URL` | Private PostgreSQL connection string, server only |
| `PORT` / `API_PORT` | Platform `PORT` takes precedence; otherwise `API_PORT` defaults to 4000. Listens on `0.0.0.0`. |
| `WEB_ORIGIN` | Comma-separated exact origins of both sites, including scheme and non-default ports. No wildcard. |
| `COOKIE_SECURE` | `false` only for local HTTP; `true` for HTTPS (`Secure`, `SameSite=None`, `Partitioned`). |
| `SESSION_TTL_DAYS` | Positive number of days, default 14 |

Use HTTPS, separate role accounts and an approved office phone number. Confirm operator access, terms, retention, backups, restore rehearsal and reconciliation of a shadow month before real use. Deployment and operator approval are separate from a passing build.

## Authentication and errors

- Passwords are bcrypt hashes. The database stores a SHA-256 hash of each opaque session token.
- Web uses the HttpOnly `darori_session` cookie with `credentials: "include"` and `SameSite=Lax` for local HTTP. Only a login with `X-Darori-Platform: native` returns a token for secure device storage and bearer requests.
- Restore identity with `GET /auth/me` before loading records. `POST /auth/logout` revokes the session. API responses use `Cache-Control: no-store`.
- Use `error.code` and optional `error.reason` for localized messages, never raw diagnostics. `INTERNAL_ERROR` has a generic message.

For the earlier Expo client only, use `pnpm dev:client` and set `EXPO_PUBLIC_API_URL` to a reachable API address on physical devices. The app identifier in `apps/client/app.config.ts` still needs confirmation before a store release.
