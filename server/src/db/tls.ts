import { readFileSync } from 'node:fs'

/**
 * PostgreSQL TLS policy for SignalDesk.
 *
 * - Loopback hosts (`localhost`, `127.0.0.1`, `::1`) connect without TLS,
 *   matching the local docker-compose PostgreSQL (which does not enable TLS).
 * - Every other host requires TLS with certificate-chain and hostname
 *   verification (`rejectUnauthorized: true`). node-postgres passes the
 *   options to `tls.connect` with the database hostname as the TLS server
 *   name, so Node validates both the chain and the hostname.
 * - A private CA can be trusted with `DATABASE_SSL_CA` (PEM text) or
 *   `DATABASE_SSL_CA_FILE` (path to a PEM file).
 * - TLS query parameters in the connection string are rejected. node-postgres
 *   replaces the explicit `ssl` option with whatever it parses from the
 *   connection string (`sslmode=disable`, `sslmode=no-verify`, `ssl=0`, ...),
 *   which would silently override or weaken the policy below.
 */

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1'])

/** Connection-string query parameters that node-postgres treats as TLS settings. */
const TLS_QUERY_PARAMS = new Set([
  'ssl',
  'sslmode',
  'sslcert',
  'sslkey',
  'sslrootcert',
  'sslnegotiation',
  'uselibpqcompat',
])

const PEM_CERTIFICATE = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/

export type DatabaseSslConfig = false | { rejectUnauthorized: true; ca?: string }

export interface DatabaseConnectionConfig {
  /** The validated connection string, passed to `pg` unchanged. */
  connectionString: string
  /** Explicit `ssl` option for `pg`; never `undefined`, so `PGSSLMODE` cannot apply. */
  ssl: DatabaseSslConfig
  /** Normalised hostname the policy was chosen for (never contains credentials). */
  host: string
}

export class DatabaseTlsConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DatabaseTlsConfigError'
  }
}

function normaliseHost(hostname: string): string {
  // WHATWG URL keeps IPv6 hosts bracketed (`[::1]`).
  return hostname.trim().toLowerCase().replace(/^\[|\]$/g, '')
}

function readTrustedCa(env: NodeJS.ProcessEnv): string | undefined {
  const inline = env.DATABASE_SSL_CA?.trim()
  const file = env.DATABASE_SSL_CA_FILE?.trim()

  if (inline && file) {
    throw new DatabaseTlsConfigError('Set only one of DATABASE_SSL_CA or DATABASE_SSL_CA_FILE, not both.')
  }
  if (!inline && !file) return undefined

  let ca = inline
  let source = 'DATABASE_SSL_CA'
  if (file) {
    source = 'DATABASE_SSL_CA_FILE'
    try {
      ca = readFileSync(file, 'utf8').trim()
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      throw new DatabaseTlsConfigError(
        `Could not read DATABASE_SSL_CA_FILE${code ? ` (${code})` : ''}. Check that the file exists and is readable.`,
      )
    }
  }

  if (!ca || !PEM_CERTIFICATE.test(ca)) {
    throw new DatabaseTlsConfigError(
      `${source} must contain a PEM-encoded CA certificate (-----BEGIN CERTIFICATE----- ... -----END CERTIFICATE-----).`,
    )
  }
  return ca
}

/**
 * Resolve the connection string and TLS options for the PostgreSQL pool.
 *
 * Errors never include the connection string or credentials.
 */
export function resolveDatabaseConnection(
  databaseUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): DatabaseConnectionConfig {
  const raw = (databaseUrl ?? '').trim()
  if (!raw) {
    throw new DatabaseTlsConfigError('DATABASE_URL is not set. Copy .env.example to .env or configure the environment.')
  }

  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new DatabaseTlsConfigError('DATABASE_URL is not a valid postgres:// or postgresql:// URL.')
  }

  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new DatabaseTlsConfigError('DATABASE_URL must use the postgres:// or postgresql:// scheme.')
  }

  const tlsParam = Array.from(url.searchParams.keys()).find((key) => TLS_QUERY_PARAMS.has(key.toLowerCase()))
  if (tlsParam) {
    throw new DatabaseTlsConfigError(
      `DATABASE_URL must not contain the "${tlsParam.toLowerCase()}" query parameter. ` +
        'SignalDesk sets database TLS itself: loopback hosts (localhost, 127.0.0.1, ::1) use plaintext, ' +
        'and every other host requires verified TLS. Remove TLS parameters from DATABASE_URL; ' +
        'use DATABASE_SSL_CA or DATABASE_SSL_CA_FILE if a private CA certificate must be trusted.',
    )
  }

  const host = normaliseHost(url.hostname)
  if (!host) {
    throw new DatabaseTlsConfigError(
      'DATABASE_URL must include a host (for example localhost, 127.0.0.1 or [::1] for a local database).',
    )
  }

  if (LOOPBACK_HOSTS.has(host)) {
    return { connectionString: raw, ssl: false, host }
  }

  const ca = readTrustedCa(env)
  return {
    connectionString: raw,
    ssl: ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: true },
    host,
  }
}
