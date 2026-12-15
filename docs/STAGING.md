# Staging deployment notes

Use a staging-only Supabase project and database. Do not copy production or real participant data into it.

## Photo storage

- Set `PHOTO_STORAGE_DRIVER=supabase` on Render. Render startup intentionally fails without it.
- Create one **private** Supabase Storage bucket for activity photos and set `SUPABASE_PHOTO_BUCKET` to its name.
- Keep the bucket private: no public bucket setting, no public/read policies, and no signed/public URLs in the app.
- Set `SUPABASE_URL` to the project HTTPS URL and `SUPABASE_SERVICE_ROLE_KEY` only as a hosting-provider secret. The service role key must never appear in client envs, logs, docs, or git.
- Photo objects use random keys; the API streams them only after an authenticated authorization check.

## Database

- Use an isolated Postgres session-pool connection string for the API `DATABASE_URL`, with SSL enabled/required by the provider.
- If the database is Supabase Postgres, disable the public Data API/PostgREST exposure for Prisma-managed tables. The API must be the only application access path; Prisma does not use the Data API.
- Run `pnpm db:migrate:deploy` once, deliberately, only after the exact environment has been approved.
- Never auto-seed staging. Seeds are synthetic local-test data only.

## API web runtime

Required values include placeholders only in `.env.example`; set real values in the hosting secret store:

- `WEB_ORIGIN` must contain both deployed web origins (requester/helper app and admin app), comma-separated, with no trailing slash.
- `COOKIE_SECURE=true`
- `RENDER=true` is normally supplied by Render.

From the service repository root on Node 22.19, build with
`pnpm install --frozen-lockfile && pnpm --filter api prisma:generate && pnpm --filter api build`.
Start the compiled API with:

```bash
pnpm --filter api start
```

## Frontend deployment

For the `dolbom-admin` Node service, set `NEXT_PUBLIC_USE_REAL_API=true` and
`INTERNAL_API_URL` to the HTTPS API origin before `npm ci && npm run build`.
Start with `npm run start -- -H 0.0.0.0 -p "$PORT"`. Use a separate hostname
for the mobile app and set its `INTERNAL_API_URL` to the same API origin.

For the requester/helper Next.js app on Render, build with:

```bash
bash scripts/render-build.sh
```

`SERVICE_COMMIT` must be the full reviewed `dolbom-service` commit SHA because the app consumes `../dolbom-service/packages/contracts` as a file dependency. Start the app with:

```bash
pnpm exec next start -H 0.0.0.0 -p "$PORT"
```
