import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Pool } from 'pg'
import type { Express } from 'express'
import { assertDisposableTestDatabase } from './testDbGuard.js'

/**
 * Database-backed API integration tests.
 *
 * These run only when TEST_DATABASE_URL points at a disposable PostgreSQL
 * database (CI provides a postgres service container; local dev can point at
 * a scratch database). Without it the suite is skipped so `npm test` still
 * works for contributors without Postgres.
 */
const testDbUrl = process.env.TEST_DATABASE_URL
if (testDbUrl) assertDisposableTestDatabase(testDbUrl)

describe.skipIf(!testDbUrl)('API integration (real PostgreSQL)', () => {
  let pool: Pool
  let server: Server
  let baseUrl = ''
  let app: Express

  const api = async (path: string, init?: RequestInit) => {
    const res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    })
    const text = await res.text()
    let body: unknown = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = text
    }
    return { status: res.status, body: body as Record<string, any> }
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = testDbUrl
    process.env.SEED_ON_EMPTY = 'false'
    process.env.SIMULATE_LATENCY_MS = '0'
    // Import after env is set: pool/config read env at module load.
    const poolMod = await import('../db/pool.js')
    const migrateMod = await import('../db/migrate.js')
    const appMod = await import('../app.js')
    pool = poolMod.pool
    await migrateMod.migrate()
    app = appMod.createApp()
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve())
    })
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()))
    if (pool) await pool.end()
  })

  beforeEach(async () => {
    await pool.query(
      'TRUNCATE findings, briefs, project_sources, projects, sources, activity_events, tags RESTART IDENTITY CASCADE',
    )
  })

  it('reports health for the live database', async () => {
    const res = await api('/api/health')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ ok: true, db: 'ok', sim: true })
  })

  it('validates payloads and returns field-level 400 errors', async () => {
    const res = await api('/api/projects', { method: 'POST', body: JSON.stringify({ name: 'x' }) })
    expect(res.status).toBe(400)
    expect(res.body.code).toBe('validation')
    expect(res.body.fields.name).toBeTruthy()

    const finding = await api('/api/findings', { method: 'POST', body: JSON.stringify({ title: 'ab' }) })
    expect(finding.status).toBe(400)
    expect(finding.body.fields.title).toBeTruthy()
  })

  it('creates projects and normalizes duplicate source URLs', async () => {
    const project = await api('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Integration Project', tags: ['alpha', 'beta'] }),
    })
    expect(project.status).toBe(201)
    expect(project.body.name).toBe('Integration Project')

    const sourceBody = {
      display_name: 'Example Wire',
      url: 'https://Example.com:443/reports/?a=1',
      category: 'wire-service',
    }
    const first = await api('/api/sources', { method: 'POST', body: JSON.stringify(sourceBody) })
    expect(first.status).toBe(201)
    expect(first.body.url_key).toBe('https://example.com/reports?a=1')

    const dup = await api('/api/sources', {
      method: 'POST',
      body: JSON.stringify({ ...sourceBody, url: 'https://example.com/reports/?a=1' }),
    })
    expect(dup.status).toBe(409)
    expect(dup.body.code).toBe('duplicate')

    const badScheme = await api('/api/sources', {
      method: 'POST',
      body: JSON.stringify({ ...sourceBody, url: 'ftp://example.com/file' }),
    })
    expect(badScheme.status).toBe(400)
  })

  it('returns stable, duplicate-free pages when sort keys tie', async () => {
    const project = await api('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Pagination Project' }),
    })
    expect(project.status).toBe(201)
    const projectId = project.body.id as string

    // Six findings sharing identical created_at, priority, and confidence.
    // Without a unique ORDER BY tiebreaker, LIMIT/OFFSET pages could overlap.
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO findings (title, project_id, priority, confidence, created_at)
       SELECT 'Tied finding ' || g, $1, 'medium', 0.5, timestamptz '2026-01-01 00:00:00+00'
       FROM generate_series(1, 6) AS g
       RETURNING id`,
      [projectId],
    )
    const allIds = inserted.rows.map((r) => r.id).sort()

    for (const sort of ['created_at', 'priority', 'confidence']) {
      const seen: string[] = []
      for (let page = 1; page <= 3; page++) {
        const res = await api(
          `/api/findings?project_id=${projectId}&sort=${sort}&page=${page}&page_size=2`,
        )
        expect(res.status).toBe(200)
        expect(res.body.total).toBe(6)
        expect(res.body.pages).toBe(3)
        expect(res.body.items).toHaveLength(2)
        seen.push(...res.body.items.map((f: { id: string }) => f.id))
      }
      expect(new Set(seen).size, `sort=${sort}`).toBe(6)
      expect([...seen].sort()).toEqual(allIds)
    }
  })

  it('enforces finding validation and supports archive/filter lifecycle', async () => {
    const project = await api('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Lifecycle Project' }),
    })
    const projectId = project.body.id as string

    const bad = await api('/api/findings', {
      method: 'POST',
      body: JSON.stringify({ title: 'Valid title', confidence: 2 }),
    })
    expect(bad.status).toBe(400)

    const created = await api('/api/findings', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Lifecycle finding',
        project_id: projectId,
        priority: 'high',
        tags: ['tag-one'],
      }),
    })
    expect(created.status).toBe(201)
    const id = created.body.id as string

    const patched = await api(`/api/findings/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ archived: true }),
    })
    expect(patched.status).toBe(200)
    expect(patched.body.archived).toBe(true)

    const active = await api(`/api/findings?project_id=${projectId}`)
    expect(active.body.total).toBe(0)
    const archived = await api(`/api/findings?project_id=${projectId}&archived=archived`)
    expect(archived.body.total).toBe(1)
    expect(archived.body.items[0].source_name).toBeNull()
  })

  it('rejects stale brief writes with a 409 conflict', async () => {
    const brief = await api('/api/briefs', {
      method: 'POST',
      body: JSON.stringify({ title: 'Integration Brief' }),
    })
    expect(brief.status).toBe(201)
    const id = brief.body.id as string

    const staleBase = new Date(Date.now() - 60_000).toISOString()
    const conflict = await api(`/api/briefs/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: 'Stale write', base_updated_at: staleBase }),
    })
    expect(conflict.status).toBe(409)
    expect(conflict.body.code).toBe('conflict')
    expect(conflict.body.server.title).toBe('Integration Brief')

    const fresh = await api(`/api/briefs/${id}`)
    const update = await api(`/api/briefs/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        title: 'Updated Brief',
        key_findings: [{ id: 'kf1', text: 'Key point', finding_ids: [] }],
        status: 'final',
        base_updated_at: fresh.body.updated_at,
      }),
    })
    expect(update.status).toBe(200)
    expect(update.body.title).toBe('Updated Brief')
    expect(update.body.status).toBe('final')

    const activity = await api('/api/activity?limit=10')
    expect(activity.status).toBe(200)
    expect(activity.body.some((e: { type: string }) => e.type === 'brief.finalized')).toBe(true)
  })

  it('serves dashboard stats and monitor status without SQL errors', async () => {
    const project = await api('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Stats Project' }),
    })
    expect(project.status).toBe(201)
    const finding = await api('/api/findings', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Critical unread finding',
        project_id: project.body.id,
        priority: 'critical',
        confidence: 0.4,
      }),
    })
    expect(finding.status).toBe(201)

    const stats = await api('/api/stats')
    expect(stats.status).toBe(200)
    expect(stats.body.findings).toMatchObject({ total: 1, unread: 1, highPriorityUnread: 1 })
    expect(stats.body.projects).toMatchObject({ total: 1, active: 1 })
    expect(stats.body.series14d).toHaveLength(14)
    expect(stats.body.alerts).toHaveLength(1)
    expect(stats.body.alerts[0].title).toBe('Critical unread finding')

    const monitor = await api('/api/monitor')
    expect(monitor.status).toBe(200)
    expect(monitor.body).toMatchObject({ total: 0, enabled: 0, sim: true })
  })

  it('returns a JSON 404 for unknown API routes', async () => {
    const res = await api('/api/does-not-exist')
    expect(res.status).toBe(404)
    expect(res.body).toEqual({ error: 'Not found', code: 'not_found' })
  })
})
