/**
 * Safety guard for destructive PostgreSQL integration tests.
 *
 * The integration suite runs TRUNCATE on application tables. Requiring the
 * target database name to carry a test marker prevents an accidentally
 * exported production `TEST_DATABASE_URL` from wiping real data.
 */
const TEST_DB_NAME = /(^|[-_])(test|tests|testing)([-_]|$)/

export function assertDisposableTestDatabase(url: string): void {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error('TEST_DATABASE_URL is not a valid URL.')
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error('TEST_DATABASE_URL must be a postgres:// or postgresql:// URL.')
  }

  let dbName: string
  try {
    dbName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''))
  } catch {
    throw new Error('TEST_DATABASE_URL has an invalid database name.')
  }

  if (!TEST_DB_NAME.test(dbName.toLowerCase())) {
    throw new Error(
      `Refusing to run destructive integration tests against database "${dbName || '(none)'}". ` +
        'TEST_DATABASE_URL must point to a disposable database whose name includes a test marker ' +
        '(for example signaldesk_test).',
    )
  }
}
