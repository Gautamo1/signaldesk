# SignalDesk

**Portfolio:** [gautamo1.github.io](https://gautamo1.github.io) · **Screenshots:** [`docs/screenshots/`](docs/screenshots/)

SignalDesk is a local research-operations console: it monitors a set of sources, collects the resulting findings in a triage inbox, lets you group evidence into research projects, and turns that evidence into structured briefs — all in one dense, terminal-inspired interface.

**The problem it addresses.** Research work tends to spread across browser tabs, bookmarks and ad-hoc notes: a source changes, a finding sits untriaged, and a brief is assembled by copying references from three different places. SignalDesk puts the whole loop — monitor, triage, project, write — in one place over a single relational model.

**What makes it technically interesting.** It is a full-stack TypeScript application with a typed client/server contract, a PostgreSQL schema with migrations and seeds, a pure query builder that keeps filter/sort/pagination logic testable, deterministic pagination with tie-broken ordering, optimistic-concurrency protection for brief edits, and integration tests that run the real Express app against a real PostgreSQL database. The monitoring feed is deliberately simulated and labelled as such in the UI; no scraping or external integrations are pretended.

**Scope and boundaries**

- **Single-user demo, no authentication.** Every route is unauthenticated. The server binds to `127.0.0.1` by default and refuses a non-loopback interface unless you explicitly opt in with `ALLOW_UNAUTHENTICATED_BIND=true`. Put it behind an authenticating reverse proxy before exposing it to anyone else, or keep it local.
- **Monitoring is simulated.** The background monitor generates synthetic findings from template pools (`server/src/sim/templates.ts`) every 20 seconds and records them in the database. It makes **no outbound network requests** and does not scrape the configured source URLs; those URLs are reference metadata only. The UI status bar reads “SIMULATED FEED”.
- **Seeded content is fictional.** The demo research world (projects, sources, findings, briefs) is synthetic sample data.

## Stack

| Layer | Technology |
| --- | --- |
| Client | React 19, TypeScript, Vite 6, Tailwind CSS v4, TanStack Query, Recharts, Zustand, React Router 7 |
| Server | Node 22+, Express 4, zod 4 |
| Database | PostgreSQL 16+ (local: Docker Compose; CI: PostgreSQL service container) |
| Deploy | Single service — Express serves the built SPA **and** the JSON API |

## Features

- **Command Center** — KPI tiles with sparklines, a 14-day findings trend, category breakdown, priority alerts, an activity timeline and a project overview.
- **Projects** — create, edit and delete projects with tags, status, priority and source assignment. Tabs for Overview, Findings, Briefs and Sources. Deleting a project keeps its findings and briefs and leaves them unassigned.
- **Evidence Inbox** — debounced search and filters synced to the URL; a paginated table (cards on mobile); `J`/`K`/`Enter`/`X`/`M`/`R` keyboard triage; a detail drawer with inline project assignment, priority changes, review/archive with undo, and a source link. Ordering is deterministic via a primary-key tiebreaker so pages never repeat or skip rows.
- **Source Monitor** — add, edit and remove sources with URL normalisation and duplicate detection (`409` for duplicates), category, check interval, enable/disable, and a manual “Check now” action that runs against the simulated generator.
- **Brief Builder** — a sectioned editor (executive summary, key findings linked to evidence, evidence references, timeline, open questions, analyst notes, conclusions) with debounced autosave, optimistic-concurrency conflict recovery, and a printable preview.
- **Command Palette** — `Ctrl/⌘+K` or `/` for fuzzy search across commands, navigation, projects and findings.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser — React 19 SPA"]
    UI["Pages and features"]
    Query["TanStack Query cache"]
    Store["Zustand UI store"]
    UI --> Query
    UI --> Store
  end

  subgraph Server["Node 22 / Express 4 (single process)"]
    App["app.ts — middleware and routers"]
    Routes["projects · findings · sources · briefs · activity · stats"]
    Validate["zod validation + query builder"]
    Monitor["sim/monitor.ts — simulated feed"]
    App --> Routes --> Validate
  end

  DB[("PostgreSQL")]
  Store --> UI
  Query -->|"REST /api/*"| App
  Validate -->|"parameterised SQL"| DB
  Monitor -->|"generated findings"| DB
  App -->|"serves built SPA"| Browser
```

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the data model, request flow and design notes.

### Request flow

1. A React page reads data through TanStack Query, which calls the Express API under `/api/*`.
2. `server/src/app.ts` builds the Express app; routers parse input with zod and delegate list filtering to a pure query builder (`server/src/routes/findings-query.ts`).
3. SQL runs through `pg` with parameterised values. Filter values are never interpolated, and sort columns, sort direction and archive modes come from allowlists. A unique `f.id` tiebreaker is appended to every `ORDER BY`.
4. Brief updates send `base_updated_at`. If the row changed since the client loaded it, the API returns `409 { code: 'conflict', server }` and the client can recover instead of overwriting someone else's edit.
5. The simulated monitor (`server/src/sim/monitor.ts`) periodically inserts generated findings; the UI labels them as simulated.

### Engineering decisions

- **One Express process** serves both the built SPA and the API, which keeps local development and single-node deployment simple for a single-user tool.
- **zod at the boundary** parses every request body and query parameter, so invalid input is rejected before it reaches SQL.
- **A pure, unit-tested query builder** keeps filtering, sorting and pagination logic out of the route handlers and testable without a database.
- **Migrations in lexical order** are applied by `server/src/db/migrate.ts` and tracked in `schema_migrations`; an empty database is seeded on first start when `SEED_ON_EMPTY=true`.
- **Guarded integration tests**: the integration suite truncates application tables before each test and refuses to run unless the database name contains a test marker such as `_test`.
- **The DB pool retries transient connection errors**, which helps with managed/free-tier PostgreSQL cold starts.
- **Honest simulated data**: rather than implying a live ingestion pipeline, the feed is synthetic and labelled in the UI and in this README.

## Project structure

```text
signaldesk/
├── client/                       # React SPA (src/, components, pages, hooks, tests)
├── server/
│   ├── src/
│   │   ├── app.ts                # Express app (middleware + routers)
│   │   ├── index.ts              # startup: bind checks, migrations, seeding, shutdown
│   │   ├── config.ts             # environment configuration + bind-host guard
│   │   ├── db/                   # pool, migrate.ts, SQL migrations, seed
│   │   ├── routes/               # projects, findings, sources, briefs, activity, stats
│   │   ├── sim/                  # simulated monitor + templates
│   │   └── __tests__/            # PostgreSQL integration tests
│   └── ...
├── docs/
│   ├── ARCHITECTURE.md
│   └── screenshots/
├── docker-compose.yml            # PostgreSQL 16 for local development
├── .env.example
└── .github/workflows/ci.yml
```

## Quick start

Requirements: Node 22.12+ (required by the Vitest 5 toolchain), npm, and PostgreSQL 16+ (a Docker Compose file is included for the database).

```bash
# 1. Install
npm ci

# 2. Start PostgreSQL (if you do not already have one)
docker compose up -d db

# 3. Environment (defaults match docker-compose)
cp .env.example .env

# 4. Run API (:4000) and client dev server (:5173, proxies /api)
npm run dev
```

Open `http://localhost:5173`. An empty database is seeded automatically with the fictional sample world.

### Production-style build

```bash
npm run build     # tsc server -> server/dist, vite client -> dist/client
npm start         # node server/dist/index.js (serves SPA + API on HOST:PORT)
```

## Configuration

Environment variables are read at startup (see `.env.example`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | — | PostgreSQL connection string (required) |
| `DATABASE_SSL_CA` | - | Optional PEM-encoded CA certificate(s) trusted for remote PostgreSQL TLS; set at most one of this and `DATABASE_SSL_CA_FILE` |
| `DATABASE_SSL_CA_FILE` | - | Optional path to a PEM CA certificate file trusted for remote PostgreSQL TLS |
| `PORT` | `4000` | HTTP port |
| `HOST` | `127.0.0.1` | Bind interface. Non-loopback values are refused unless `ALLOW_UNAUTHENTICATED_BIND=true` |
| `ALLOW_UNAUTHENTICATED_BIND` | `false` | Explicit acknowledgement that the unauthenticated app will listen on a routable interface |
| `SIMULATE_LATENCY_MS` | `0` | Artificial latency added to every `/api` response for slow-network QA |
| `SEED_ON_EMPTY` | `true` | Seed the fictional sample world when the database is empty |

### Database TLS

The pool's TLS policy is implemented in `server/src/db/tls.ts` and applied to every PostgreSQL connection (the app uses the single pool in `server/src/db/pool.ts`):

| Host in `DATABASE_URL` | TLS behaviour |
| --- | --- |
| `localhost`, `127.0.0.1`, `[::1]` (exact loopback hosts) | Plaintext (`ssl: false`), matching the Docker Compose database, which does not enable TLS |
| Any other host, including `*.render.com` and IP addresses | TLS required, with certificate-chain and hostname verification |

- **The decision is based on the parsed hostname**, never on a substring match. Hosts such as `render.com.attacker.example`, `127.0.0.2` or any non-loopback IP are treated as remote and verified.
- **Optional private CA.** If your provider's certificate is signed by a private CA, set `DATABASE_SSL_CA` to the PEM text or `DATABASE_SSL_CA_FILE` to a PEM file path (not both). The CA adds trust; chain and hostname verification stay enabled.
- **Do not put TLS settings in `DATABASE_URL`.** Query parameters `sslmode`, `ssl`, `sslrootcert`, `sslcert`, `sslkey`, `sslnegotiation` and `uselibpqcompat` are rejected at startup. `node-postgres` merges connection-string parameters over the pool's explicit `ssl` option, so allowing them would let a URL silently override or weaken the policy. `PGSSLMODE` is ignored as well because the pool always passes an explicit `ssl` option.
- **Clear startup errors.** Missing or malformed `DATABASE_URL`, non-PostgreSQL schemes, a missing host, TLS query parameters and invalid/unreadable CA settings all fail at startup with a sanitised message (no credentials or URL are echoed).

Local development keeps the `.env.example` default `postgresql://signaldesk:signaldesk@localhost:5432/signaldesk` and needs no TLS variables.

For remote or managed PostgreSQL, use the provider's standard connection URL without TLS query parameters, and add a CA only if the provider's certificate is not publicly trusted:

```bash
export DATABASE_URL=postgresql://user:password@db.example.com:5432/signaldesk
export DATABASE_SSL_CA_FILE=/etc/ssl/certs/provider-ca.pem   # optional
```

**Upgrading an existing deployment:**

1. If `DATABASE_URL` ends with a TLS query parameter such as `?sslmode=require` (or `?ssl=true`, `?sslmode=verify-full`, ...), remove it - verified TLS is now the default for every non-loopback host. Non-TLS parameters such as `application_name` can stay.
2. Remove any reliance on `PGSSLMODE`; the pool's explicit policy takes precedence.
3. Connections to `render.com` hosts are no longer exempt from certificate verification. If the database certificate is signed by a private CA, set `DATABASE_SSL_CA` or `DATABASE_SSL_CA_FILE` to that CA so verification can succeed.

## API overview

| Area | Routes |
| --- | --- |
| Health | `GET /api/health` → `{ ok, db, sim }` |
| Projects | `GET/POST /api/projects`, `GET/PATCH/DELETE /api/projects/:id` |
| Findings | `GET /api/findings` (filters, search, sort, pagination), `GET /api/findings/:id`, `POST /api/findings`, `PATCH /api/findings/:id`, `DELETE /api/findings/:id` |
| Sources | `GET/POST /api/sources`, `GET/PATCH/DELETE /api/sources/:id`, `POST /api/sources/:id/check` |
| Briefs | `GET/POST /api/briefs`, `GET/PATCH/DELETE /api/briefs/:id` (PATCH accepts `base_updated_at`) |
| Activity | `GET /api/activity` |
| Stats | `GET /api/stats` |
| Frontend | Non-`/api` routes serve the built SPA when `dist/client` exists |

## Testing

```bash
npm test                  # unit tests; DB integration tests are skipped without TEST_DATABASE_URL
npm run test:integration  # requires TEST_DATABASE_URL pointing at a disposable database
npm run typecheck         # strict TypeScript for client + server
npm run build             # compile server + bundle client
```

- **Unit tests** (8 files, 97 passed, 9 skipped in the recorded local run) cover the query builder's parameterisation, sort whitelisting and stable ordering, validation helpers, fuzzy search, formatting, configuration, the test-database guard and the database TLS policy (`server/src/db/tls.test.ts`).
- **Integration tests** (`server/src/__tests__/api.integration.test.ts`, `seed.integration.test.ts`; 2 files, 9 passed) run the real Express app against a real PostgreSQL database: migrations, health, validation errors, duplicate-source detection, tie-broken pagination, finding archive lifecycle, seeding, and brief optimistic-concurrency conflicts.
- **CI** (`.github/workflows/ci.yml`) runs unit and integration tests, typecheck, production build and `npm audit --omit=dev` with a PostgreSQL 16 service container.

To run integration tests locally against a scratch database:

```bash
docker compose up -d db
docker compose exec db createdb -U signaldesk signaldesk_test
export TEST_DATABASE_URL=postgresql://signaldesk:signaldesk@localhost:5432/signaldesk_test
npm run test:integration
```

If you use your own PostgreSQL instance, point `TEST_DATABASE_URL` at a disposable database with `_test` in its name. The integration suite truncates application tables before each test — **never point it at a database whose data you care about.**

Earlier local runs recorded: `npm test` → 8 files, 97 passed, 9 skipped; `npm run typecheck` and `npm run build` passed (the client bundle is roughly 830 kB); `npm audit --omit=dev` reported 0 vulnerabilities at that time. Re-run `npm audit` before deploying.

## Deployment notes

1. Provision PostgreSQL and set `DATABASE_URL` (and `PORT` if the platform requires it).
2. Build with `npm ci && npm run build`; start with `npm start`.
3. Because the app has no authentication layer, either keep it on a private network/loopback, or terminate authentication at a reverse proxy and set `HOST=0.0.0.0` plus `ALLOW_UNAUTHENTICATED_BIND=true`.
4. Database TLS is automatic: loopback hosts connect without TLS, and every other host requires TLS with certificate-chain and hostname verification. Remove any `sslmode`-style TLS parameters from `DATABASE_URL` and set `DATABASE_SSL_CA` or `DATABASE_SSL_CA_FILE` if a private CA is required (see [Database TLS](#database-tls)).

## Limitations

- **Not implemented (by design for this demo):** authentication/authorisation, per-user data isolation, CSRF tokens (there are no cookies or sessions), rate limiting, and audit logging beyond the in-app activity feed.
- **Simulated monitoring only.** There is no live source ingestion, scheduling against real feeds, or outbound fetching. Source URLs are stored as metadata.
- **Single process.** The monitor runs inside the API process, so running several API instances would start several monitors. It is intended for one local process.
- **Database TLS policy is fixed:** loopback hosts (`localhost`, `127.0.0.1`, `::1`) always connect without TLS, so a local PostgreSQL server that requires `hostssl` is not supported; remote hosts always verify the certificate chain and hostname, and TLS query parameters in `DATABASE_URL` are rejected rather than interpreted. Tests verify TLS against a local PostgreSQL server with a private CA; live managed-provider endpoints are not exercised by the test suite, so a provider-specific private CA may need to be supplied via `DATABASE_SSL_CA_FILE`.
- **Migrations are plain SQL files applied in lexical order**; there is no down-migration or schema-diff tooling.

## Future improvements

- Real source adapters (RSS, sitemaps, APIs) behind the existing simulated-monitor interface, with per-adapter rate limits and failure isolation.
- Authentication plus per-user or per-team data ownership, and moving the monitor into a separate worker for multi-instance deployments.
- Per-host TLS overrides (for example verified TLS to a TLS-only loopback server) and a documented production topology.
- Full-text search in PostgreSQL for fuzzy search over large finding volumes.
- Brief export formats beyond print (Markdown, PDF) and shareable read-only brief links.

## Screenshots

Captured from the running app against the fictional seed database (`docs/screenshots/`):

![Command Center](docs/screenshots/command-center.png)

| Evidence Inbox | Source Monitor |
| --- | --- |
| ![Evidence Inbox](docs/screenshots/evidence-inbox.png) | ![Source Monitor](docs/screenshots/source-monitor.png) |

The status bar reads “SIMULATED FEED” because the monitoring engine is synthetic; the seeded demo data is fictional.

## License

MIT — see [`LICENSE`](LICENSE).
