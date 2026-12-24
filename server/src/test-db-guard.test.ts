import { describe, expect, it } from 'vitest'
import { assertDisposableTestDatabase } from './__tests__/testDbGuard.js'

describe('disposable test database guard', () => {
  it('accepts test-marked PostgreSQL database names', () => {
    for (const url of [
      'postgresql://postgres@127.0.0.1:5432/signaldesk_test',
      'postgres://u:p@localhost:5432/test',
      'postgresql://u:p@db.example.com:5432/signaldesk_ci_test?sslmode=require',
    ]) {
      expect(() => assertDisposableTestDatabase(url), url).not.toThrow()
    }
  })

  it('rejects production-looking or unmarked database names', () => {
    for (const url of [
      'postgresql://postgres@127.0.0.1:5432/signaldesk',
      'postgresql://postgres@127.0.0.1:5432/prod',
      'postgresql://postgres@127.0.0.1:5432/contest',
      'postgresql://postgres@127.0.0.1:5432/',
    ]) {
      expect(() => assertDisposableTestDatabase(url), url).toThrow(/Refusing to run/)
    }
  })

  it('rejects invalid URLs and non-PostgreSQL schemes', () => {
    expect(() => assertDisposableTestDatabase('not a url')).toThrow(/not a valid URL/)
    expect(() => assertDisposableTestDatabase('sqlite:///tmp/test.db')).toThrow(/postgres/)
  })
})
