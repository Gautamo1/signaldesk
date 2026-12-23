import { describe, expect, it } from 'vitest'
import { buildFindingsQuery } from './findings-query.js'

describe('buildFindingsQuery', () => {
  it('applies no filters by default (active findings only)', () => {
    const { sql, countSql, params } = buildFindingsQuery({})
    expect(sql).toContain('f.archived = false')
    expect(sql).toContain('ORDER BY f.created_at DESC')
    // last two params are limit/offset
    expect(params[params.length - 2]).toBe(25)
    expect(params[params.length - 1]).toBe(0)
  })

  it('parameterizes search text (no interpolation into SQL)', () => {
    const { sql, countSql, params } = buildFindingsQuery({ q: "O'Brien; DROP TABLE findings--" })
    expect(sql).not.toContain("O'Brien")
    expect(params).toContain("%O'Brien; DROP TABLE findings--%")
    expect(countSql).toContain('ILIKE $1')
  })

  it('combines multiple filters with AND', () => {
    const { sql, params } = buildFindingsQuery({ project_id: 'p1', status: 'unread', priority: 'high' })
    expect(sql).toContain('f.project_id = $1')
    expect(sql).toContain('f.status = $2')
    expect(sql).toContain("f.priority = $3")
    expect(params[0]).toBe('p1')
  })

  it('supports tag containment', () => {
    const { sql, params } = buildFindingsQuery({ tag: 'shell-companies' })
    expect(sql).toContain('::text[]')
    expect(params).toContainEqual(['shell-companies'])
  })

  it('whitelists sort keys and clamps paging', () => {
    const bad = buildFindingsQuery({ sort: 'title; DROP TABLE findings--' as never, page: -5, page_size: 9999 })
    expect(bad.sql).not.toContain('DROP TABLE')
    // unknown sort falls back to created_at
    expect(bad.sql).toContain('ORDER BY f.created_at DESC')
    const last = bad.params.length
    expect(bad.params[last - 2]).toBe(100) // page_size clamped
    expect(bad.params[last - 1]).toBe(0) // page clamped to 1 -> offset 0
  })

  it('respects ascending order and confidence sort', () => {
    const { sql } = buildFindingsQuery({ sort: 'confidence', order: 'asc' })
    expect(sql).toContain('f.confidence ASC')
  })

  it('uses a unique id tiebreaker so pagination is deterministic', () => {
    for (const sort of [undefined, 'confidence', 'priority'] as const) {
      for (const order of [undefined, 'asc', 'desc'] as const) {
        const { sql } = buildFindingsQuery({ sort, order })
        // Final ORDER BY term must be the unique primary key, never a
        // non-unique column such as created_at alone.
        expect(sql).toMatch(/ORDER BY .*, f\.id (ASC|DESC) LIMIT \$/)
      }
    }
  })

  it('defaults unknown archived modes to active instead of leaking archived rows', () => {
    const { sql } = buildFindingsQuery({ archived: 'bogus' as never })
    expect(sql).toContain('f.archived = false')
    expect(buildFindingsQuery({ archived: 'all' }).sql).not.toContain('f.archived =')
    expect(buildFindingsQuery({ archived: 'archived' }).sql).toContain('f.archived = true')
  })

  it('passes only filter params to the count query (no LIMIT/OFFSET placeholders)', () => {
    const { countSql, params, countParams } = buildFindingsQuery({
      status: 'unread',
      priority: 'high',
      page: 3,
      page_size: 10,
    })
    // sql has $1, $2 for filters + $3/$4 for limit/offset; countSql only $1/$2.
    expect(params).toHaveLength(4)
    expect(countParams).toEqual([params[0], params[1]])
    expect(Math.max(...[...countSql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])))).toBe(2)
  })
})
