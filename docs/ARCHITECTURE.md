# SignalDesk Architecture

## Context

SignalDesk is a local, single-user research-operations console. It packages four workflows around one PostgreSQL database:

1. **Monitor** configured sources (simulated feed; no outbound requests).
2. **Triage** generated findings in a filterable, keyboard-driven inbox.
3. **Group** findings and sources into research projects.
4. **Write** structured briefs that cite findings and sources.

```mermaid
flowchart LR
  subgraph Browser["Browser (React 19 SPA)"]
    UI["Pages / Features"]
    Query["TanStack Query cache"]
    Store["Zustand UI store"]
    UI --> Query
    UI --> Store
  end

  subgraph Server["Node 22 / Express 4"]
    App["app.ts — middleware + routes"]
    Routers["projects · findings · sources · briefs · activity · stats"]
    Validators["zod schemas + query builder"]
    Monitor["sim/monitor.ts (20s tick)"]
    Templates["sim/templates.ts (synthetic pools)"]
    App --> Routers
    Routers --> Validators
    Monitor --> Templates
  end

  DB[("PostgreSQL 16+")]
  Seed["seed.ts (fictional world)"]

  Browser -- "fetch /api/* (same origin)" --> App
  Routers --> DB
  Monitor --> DB
  Seed --> DB
```

## Server layout

| Path | Responsibility |
| --- | --- |
| `server/src/index.ts` | Process entry: bind-host guard, migrate, seed, listen, start/stop monitor, graceful shutdown |
| `server/src/app.ts` | Express app factory (`createApp()`) with security headers, optional latency, routes, static SPA, central error handler |
| `server/src/config.ts` | Env parsing plus pure `isLoopbackHost` / `assertSafeBindHost` deployment guard |
| `server/src/db/pool.ts` | `pg.Pool` with retry helper for transient connection errors (`q`, `qOne`) |
| `server/src/db/migrate.ts` | Applies ordered SQL migrations and tracks them in `schema_migrations` |
| `server/src/db/seed.ts` | Idempotent fictional dataset when `projects` is empty |
| `server/src/db/activity.ts`, `tags.ts` | Activity-event helper, tag-count recomputation |
| `server/src/routes/findings-query.ts` | Pure SQL builder for findings list (parameterized filters, whitelisted sort, unique tiebreaker) |
| `server/src/routes/*.ts` | CRUD + stats endpoints with zod validation |
| `server/src/sim/monitor.ts` | Simulated check loop: due-source selection, error simulation, template-driven findings |
| `server/src/util/http.ts` | `ApiError`, async wrapper, consistent error mapping (zod → 400, PG 23505/23503 → 409, else 500) |

## Data model

```mermaid
erDiagram
  projects ||--o{ project_sources : "links"
  sources ||--o{ project_sources : "monitored by"
  projects ||--o{ findings : "groups"
  sources ||--o{ findings : "originates"
  projects ||--o{ briefs : "has"
  projects ||--o{ activity_events : "scopes"
  projects {
    uuid id PK
    text name
    text status
    text priority
    text[] tags
  }
  sources {
    uuid id PK
    text url
    text url_key UK
    text category
    int check_interval_min
    timestamptz last_checked_at
    text last_status
  }
  findings {
    uuid id PK
    text title
    uuid project_id FK
    uuid source_id FK
    text priority
    text status
    bool archived
    text[] tags
  }
  briefs {
    uuid id PK
    uuid project_id FK
    jsonb key_findings
    jsonb evidence_refs
    jsonb timeline
    text status
    timestamptz updated_at
  }
  activity_events {
    bigserial id PK
    text type
    uuid project_id FK
    jsonb meta
  }
```

Deletion semantics: deleting a project nulls `findings.project_id` / `briefs.project_id` (data preserved, unassigned); deleting a source nulls `findings.source_id`; `project_sources` rows cascade.

## Key design decisions

- **Pure query builder.** `buildFindingsQuery` is separate from Express so filter/sort/pagination behaviour is unit-testable without a database. Values are bound as `$n` parameters; sort keys map through a whitelist; `archived` falls back to `active`; `ORDER BY` ends with `f.id` so paginated results form a deterministic total order even when primary sort values tie.
- **App factory.** `createApp()` is separate from `index.ts` so integration tests can exercise real routes, validation, SQL, and error mapping without side effects (timers, fixed ports).
- **Optimistic concurrency for briefs.** Clients send the `updated_at` they started from as `base_updated_at`; stale writes receive `409` with the server's current copy.
- **Fail-closed deployment boundary.** Because there is no auth layer, the process refuses to bind to non-loopback interfaces without an explicit opt-in. This makes the single-user assumption explicit rather than accidental.
- **Simulated monitoring is isolated.** The monitor never performs network I/O; generated findings flow through the same tables and routes as any other finding, and activity metadata carries `simulated: true`.
- **Validation at the edges.** zod schemas cover all write bodies; Postgres constraints (`CHECK`, FKs) back them up. Unknown errors return a generic 500 without leaking internals.
