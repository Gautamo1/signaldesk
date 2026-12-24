# SignalDesk
**Portfolio:** [gautamo1.github.io](https://gautamo1.github.io) — case studies, architecture diagrams and verification notes.

A research-operations console: track sources, triage an evidence inbox, organise projects, and produce structured research briefs — in a dense, terminal-inspired interface.

> **Scope and boundaries (read first)**
> - **Single-user demo, no authentication.** Every route is unauthenticated. The server binds to `127.0.0.1` by default and refuses to bind to a non-loopback interface unless you explicitly opt in (`ALLOW_UNAUTHENTICATED_BIND=true`). Put it behind an authenticating reverse proxy before exposing it to anyone else, or keep it local.
> - **Monitoring is simulated.** The background monitor generates synthetic findings from template pools (`server/src/sim/templates.ts`) and records them in the database. **It makes no outbound network requests** and does not scrape the configured source URLs; URLs are reference metadata only. The UI labels this as a simulated feed.
> - **Seeded content is fictional.** The demo research world (projects, sources, findings, briefs) is synthetic sample data.

## Stack

| Layer    | Technology                                                                 |
| -------- | -------------------------------------------------------------------------- |
| Client   | React 19 · TypeScript · Vite 6 · Tailwind CSS v4 · TanStack Query · Recharts · Zustand · React Router 7 |
| Server   | Node 22+ · Express 4 · zod 4                                                |
| Database | PostgreSQL 16+ (local: Docker Compose; CI: postgres service container)      |
| Deploy   | Single service — Express serves the built SPA **and** the JSON API          |

## Quick start (local)

Requirements: Node 22.12+ (required by the Vitest 5 dev toolchain), npm, and PostgreSQL 16+ (Docker Compose file included).

```bash
# 1. Install
npm ci

# 2. Database (Docker required if you don't already have Postgres)
docker compose up -d db

# 3. Environment (defaults match docker-compose)
cp .env.example .env

# 4. Run API (:4000) + client dev server (:5173, proxies /api)
npm run dev
```

Open http://localhost:5173 — an empty database is seeded automatically with the fictional sample world.

### Production-style build

```bash
npm run build     # tsc server -> server/dist, vite client -> dist/client
npm start         # node server/dist/index.js (serves SPA + API on HOST:PORT)
```

## Tests and checks

```bash
npm test                # unit tests; DB integration tests are skipped without TEST_DATABASE_URL
npm run test:integration # requires TEST_DATABASE_URL pointing at a disposable database
npm run typecheck       # strict TypeScript for client + server
npm run build           # compile server + bundle client
```

- **Unit tests** cover query-builder parameterization/sort whitelisting/stable ordering, validation helpers, fuzzy search, and formatting.
- **Integration tests** (`server/src/__tests__/api.integration.test.ts`) run the real Express app against a real PostgreSQL database: migrations, health, validation errors, duplicate-source detection, tie-broken pagination, finding archive lifecycle, and brief optimistic-concurrency conflicts.
- CI (`.github/workflows/ci.yml`) runs all of the above on every push/PR with a PostgreSQL 16 service container.

To run integration tests locally against a scratch database:

```bash
# Using the bundled docker-compose database (adds a scratch test DB next to `signaldesk`)
docker compose up -d db
docker compose exec db createdb -U signaldesk signaldesk_test
export TEST_DATABASE_URL=postgresql://signaldesk:signaldesk@localhost:5432/signaldesk_test
npm run test:integration
```

If you use your own PostgreSQL instance, point `TEST_DATABASE_URL` at a disposable database with `_test` in its name.

The integration suite truncates application tables before each test — **never point it at a database whose data you care about.** As a safeguard, the suite refuses to start unless the database name includes a test marker such as `_test` (e.g. `signaldesk_test`).

## Features

- **Command Center** — KPI tiles with sparklines, 14-day findings trend, category breakdown, priority alerts, activity timeline, project overview.
- **Projects** — create/edit/delete with tags, status & priority, source assignment; Overview / Findings / Briefs / Sources tabs. Deleting a project keeps its findings and briefs (unassigned).
- **Evidence Inbox** — debounced search + filters synced to the URL; paginated table (cards on mobile); J/K/Enter/X/M/R keyboard triage; detail drawer with inline project assignment, priority, review/archive (with undo), and source link. Pagination ordering is deterministic (primary key tiebreaker) so pages never repeat or skip rows.
- **Source Monitor** — add/edit/remove sources with URL normalization + duplicate detection (409), category, check interval, enable/disable, and manual “Check now” against the **simulated** generator.
- **Brief Builder** — sectioned editor (exec summary, key findings linked to evidence, evidence refs, timeline, open questions, analyst notes, conclusions); debounced autosave; optimistic-concurrency conflict recovery; printable preview.
- **Command Palette** — `Ctrl/⌘+K` or `/` fuzzy search across commands, navigation, projects, and findings.

## Architecture notes

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the data model, request flow, and design decisions.

- `server/src/db/migrate.ts` applies SQL migrations in lexical order (tracked in `schema_migrations`).
- `server/src/sim/monitor.ts` is the simulated monitor; `sim/templates.ts` holds per-category content pools.
- Findings filtering lives in a pure, unit-tested builder (`routes/findings-query.ts`) — all values parameterized, sort/order/archived modes whitelisted, unique `f.id` tiebreaker appended to `ORDER BY`.
- Brief updates accept `base_updated_at`; mismatched writes return `409 { code: 'conflict', server }`.
- The DB pool retries transient connection errors (free-tier Postgres cold starts).
- `server/src/app.ts` builds the Express app; `server/src/index.ts` handles startup, binding checks, migrations, seeding, and graceful shutdown.
- `SIMULATE_LATENCY_MS=800 npm run dev` adds artificial API latency for slow-network QA.

## Environment variables

| Variable                      | Default     | Purpose                                                                                     |
| ----------------------------- | ----------- | ------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                | —           | PostgreSQL connection string (required)                                                     |
| `PORT`                        | `4000`      | HTTP port                                                                                   |
| `HOST`                        | `127.0.0.1` | Bind interface. Non-loopback values are refused unless `ALLOW_UNAUTHENTICATED_BIND=true`    |
| `ALLOW_UNAUTHENTICATED_BIND`  | `false`     | Explicit acknowledgement that the unauthenticated app will listen on a routable interface  |
| `SIMULATE_LATENCY_MS`         | `0`         | Artificial API latency for QA                                                              |
| `SEED_ON_EMPTY`               | `true`      | Seed the fictional sample world when the database is empty                                  |

## Dependency and security posture

- `npm audit` (production and dev) reports **0 known vulnerabilities** at the time of the remediation pass; `package-lock.json` is committed and pinned. Re-run `npm audit` before deployment.
- Security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`), `x-powered-by` disabled, JSON body limit 1 MB, zod validation on writes, parameterized SQL, and a bind-host guard are in place.
- **Not implemented (by design for this demo):** authentication/authorization, per-user data isolation, CSRF tokens (no cookies/sessions), rate limiting, and audit logging beyond the in-app activity feed. Do not expose the API publicly without an authenticating proxy or adding those controls.

## Deployment notes

1. Provision Postgres and set `DATABASE_URL` (and `PORT` if the platform requires it).
2. Build with `npm ci && npm run build`; start with `npm start`.
3. Because the app has no authentication layer, either keep it on a private network/loopback, or terminate authentication at a reverse proxy and set `HOST=0.0.0.0` plus `ALLOW_UNAUTHENTICATED_BIND=true`.
4. On managed Postgres that requires TLS, the pool enables TLS automatically for `render.com` hosts. For other TLS-only providers, append `?sslmode=require` to `DATABASE_URL` and review certificate settings.

## Screenshots

Captured from the running app against the fictional seed database (`docs/screenshots/`):

![Command Center](docs/screenshots/command-center.png)

| Evidence Inbox | Source Monitor |
| --- | --- |
| ![Evidence Inbox](docs/screenshots/evidence-inbox.png) | ![Source Monitor](docs/screenshots/source-monitor.png) |

The status bar reads “SIMULATED FEED” because the monitoring engine is synthetic; the seeded demo data is fictional.
