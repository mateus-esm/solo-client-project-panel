---
name: DB migrations workflow
description: How to apply schema changes in this project without hanging tools.
---
`drizzle-kit push` can prompt to truncate populated tables when it detects legacy unique-index differences. Post-merge setup must not run it: it hangs in the noninteractive runner, and `--force` can approve destructive data-loss operations. All schema changes need an idempotent SQL migration in `lib/db/migrations/`, applied by `migrate.mjs`.

**Why:** A merge hook once stalled while Drizzle asked whether to truncate the projects table just to reconcile an old unique-index shape. A forced push could hide the prompt by risking project data.

**How to apply:** For schema changes: (1) apply idempotent DDL through a numbered SQL migration (or `psql "$DATABASE_URL"` when applying directly in development), (2) update the Drizzle schema to match the real database index names/conditions, and (3) verify the migration runner applies it. Keep post-merge setup to frozen dependency installation and the migration runner.

**Stale types after schema edits:** the workspace uses TS project references — after editing `lib/db/src/schema/*`, run `pnpm exec tsc -b` in `lib/db` (or the consuming package) or the api-server typecheck reads stale `lib/db/dist/*.d.ts` and reports phantom "no exported member" errors.

**Legacy SQL defaults:** A Drizzle `.default()` declaration is not proof that a legacy development database has the corresponding SQL default.

**Why:** Authenticated HTTP tests found older required project columns without the SQL defaults declared in the schema.

**How to apply:** Give real-database test fixtures explicit baseline required values. If a default is relevant to a feature, verify its actual SQL definition rather than assuming schema declarations or the migration ledger guarantee it.
