import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Pool } from 'pg'
import { assertDisposableTestDatabase } from './testDbGuard.js'

/**
 * Verifies the first-run seed path against a disposable PostgreSQL database.
 * Skipped unless TEST_DATABASE_URL is set. Truncates application tables.
 */
const testDbUrl = process.env.TEST_DATABASE_URL
if (testDbUrl) assertDisposableTestDatabase(testDbUrl)

describe.skipIf(!testDbUrl)('seedIfEmpty integration (real PostgreSQL)', () => {
  let pool: Pool

  beforeAll(async () => {
    process.env.DATABASE_URL = testDbUrl
    process.env.SEED_ON_EMPTY = 'true'
    const poolMod = await import('../db/pool.js')
    const migrateMod = await import('../db/migrate.js')
    pool = poolMod.pool
    await migrateMod.migrate()
    await pool.query(
      'TRUNCATE findings, briefs, project_sources, projects, sources, activity_events, tags RESTART IDENTITY CASCADE',
    )
  })

  afterAll(async () => {
    if (pool) await pool.end()
  })

  it('seeds the documented fictional sample world on an empty database', async () => {
    const seedMod = await import('../db/seed.js')
    await seedMod.seedIfEmpty()

    const counts = await pool.query<{
      projects: number
      sources: number
      findings: number
      briefs: number
      activity: number
    }>(`
      SELECT
        (SELECT count(*)::int FROM projects) AS projects,
        (SELECT count(*)::int FROM sources) AS sources,
        (SELECT count(*)::int FROM findings) AS findings,
        (SELECT count(*)::int FROM briefs) AS briefs,
        (SELECT count(*)::int FROM activity_events) AS activity
    `)
    expect(counts.rows[0]).toEqual({
      projects: 5,
      sources: 6,
      findings: 47,
      briefs: 2,
      activity: expect.any(Number),
    })
    expect(counts.rows[0].activity).toBeGreaterThan(0)

    // Idempotent: a second run must not duplicate the sample world.
    await seedMod.seedIfEmpty()
    const after = await pool.query<{ projects: number; findings: number }>(
      'SELECT (SELECT count(*)::int FROM projects) AS projects, (SELECT count(*)::int FROM findings) AS findings',
    )
    expect(after.rows[0]).toEqual({ projects: 5, findings: 47 })
  })
})
