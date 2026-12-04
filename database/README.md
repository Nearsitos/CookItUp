# CookItUp database setup

## Local setup

1. Install Node.js and Docker, then run `npm install` at the repository root and `npm --prefix Server install`.
2. Copy `.env.example` to `.env` and set `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, and `DB_ROOT_PASSWORD`. Keep `.env` private. The checked-in template contains placeholders only.
3. Start MySQL with `docker compose up -d database`. Compose binds port 3306 to `127.0.0.1` and stores data in the existing named volume `cookitup_mysql_data`. On the original development machine, keep using the existing `cookitup-db` container and volume; do not remove the volume.
4. Apply schema updates with `npm run db:migrate` and inspect the result with `npm run db:status`.
5. Optionally import the starter dataset using `npm run db:seed`. The seed imports `client/data/inventory.json` and `client/data/recipes.json`. It does not use `client/mock-data/`.
6. Start the Express backend with `npm start` (or `npm run dev:server` while developing). `/api/health` checks connectivity.

## Adding migrations

Add SQL files under `Server/db/migrations/` with zero-padded sequence names such as `002_add_expiry_date.sql`. The runner executes matching files in filename order and records each successful file and checksum in `schema_migrations`. Applied versions are skipped only after their current SQL checksums match the recorded checksums. If an applied migration is changed or its file is missing, execution stops and names that migration; it does not rewrite migration history or continue with later migrations. A failed statement does not get a tracking row. MySQL DDL can implicitly commit, so make migrations retryable with additive statements such as `CREATE TABLE IF NOT EXISTS`; never put destructive resets in an automatic migration. Do not edit a migration after it has been applied; add another numbered migration instead. `npm run db:status` displays pending, applied, or changed migration files.

## Recovering from a partially applied migration

MySQL may commit DDL statements as they run. If a migration fails partway through, earlier table or index changes can remain even though its filename is absent from `schema_migrations`. Treat that as an interrupted deployment and inspect before retrying:

1. Stop automatic/repeated migration attempts and record the failed migration filename and error. Do not drop the database, tables, or volume.
2. Take a database backup before making a recovery change. Inspect the migration statements in order and compare them with the live tables, columns, indexes, and constraints using read-only tools such as `SHOW CREATE TABLE`, `SHOW INDEX`, and `information_schema` queries.
3. Decide statement by statement whether each change is absent, fully present, or only partly present. Also check whether any application data could have been written into newly created structures.
4. For changes that are absent, use the normal migration runner after making a safe retry plan. For changes already present or partially present, reconcile them manually with additive, non-destructive SQL so the database matches the intended post-migration schema. Do not assume that a whole migration either ran or did not run.
5. Once the schema has been reconciled, retry `npm run db:migrate`. The migration is recorded only after its SQL completes successfully. If the SQL itself must be corrected, update the still-unapplied migration only after confirming the partial state and making the corrected statements safe to rerun. Never change an already recorded migration to bypass the checksum guard.
6. Run `npm run db:status` and inspect the resulting schema before resuming application use. If safe reconciliation is unclear, preserve the database and get a database administrator to review it rather than resetting it.

## Schema overview

`Server/db/migrations/001_initial_schema.sql` creates:

- `users` and `inventory_items` for separate user inventories; demo starter records are identified with `is_demo`.
- `ingredients`, shared by inventories and recipes.
- `recipes` and the ordered `recipe_ingredients` relationship.
- `dietary_preferences` and `user_dietary_preferences` for diets, allergies, and restrictions.
- `recipe_interactions` for future personalization events.

The current JSON IDs are retained as `inventory_items.id` and `recipes.id`. Recipe fields retain image, preparation time, category, description and ordered steps; ingredients remain ordered and linked by name. The seed is repeatable for the dedicated demo user, matching inventory IDs, recipe IDs, and ingredient names. It only upserts those demo records and does not delete records. It should not be used as an account provisioning or production user data mechanism.

## Deploying on another computer

Pull the repository, install both package sets, create a local `.env` from the template with credentials for that computer, start its local MySQL service/container, then run `npm run db:migrate` and `npm run db:status`. Run `npm run db:seed` only when that environment needs the demo data. The migration files are versioned with Git, so schema changes are repeatable without copying a database volume. Production should use a separately provisioned MySQL database and appropriately scoped credentials; keep network access private and configure `DB_HOST`/`DB_PORT` for that deployment.

## Repository audit and decisions

- The working frontend loader is `client/scripts/app.js`: it fetches `client/data/inventory.json` and `client/data/recipes.json`, with an embedded fallback. It does not use mock-data files.
- Inventory JSON uses string IDs and has name, quantity, calories, servingSize, and unit. Recipe JSON uses string IDs and has image, time, category, description, string ingredient names, and ordered steps. The tables preserve these IDs and values; servings/nutrition beyond the provided calorie and serving size values are not inferred.
- The client service modules are not currently wired into the loader and use mock paths that do not match the existing placeholder files (including singular `recipe.json` and `scan.json`). `userService.js` similarly refers to a missing user mock file. These services target planned endpoints; the server currently only implements `/` and `/api/health`.
- `client/docs/api-contract.md` describes future inventory, scan, preference, and recipe suggestion routes; it is not an implemented API. `client/docs/database-schema.sql` was only a placeholder.
- Dietary choices currently live in browser local storage and the option definitions are in `client/scripts/dietary.js`. This schema provides generic preference storage without attempting to infer ingredient allergen or diet tags.
- No authentication is implemented. User rows and demo seed identity are scaffolding only; application endpoints do not yet select a user.
- Existing root scripts/dependencies are kept. MySQL client dependency is already in `Server/package.json`, so migration tooling reuses it.

## Verification state

The migration/seed commands are intentionally not run as part of setup generation. The Docker socket was unavailable to this session, so the existing container, volume mapping, and live database configuration could not be inspected. After confirming the `.env` settings and the existing `cookitup-db` container on the machine, run the status command first, then migrations. No destructive database operation is included.
