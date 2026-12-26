import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { DatabaseTlsConfigError, resolveDatabaseConnection } from './tls.js'

/** Self-signed test CA generated for this suite only; never trusted outside it. */
const TEST_CA = [
  '-----BEGIN CERTIFICATE-----',
  'MIIDGzCCAgOgAwIBAgIUSl9fpP2qNMptJP3bW7Un3Dve9IswDQYJKoZIhvcNAQEL',
  'BQAwHTEbMBkGA1UEAwwSU2lnbmFsRGVzayBUZXN0IENBMB4XDTI2MTIyNjA2Mjkx',
  'OVoXDTM2MTIyMzA2MjkxOVowHTEbMBkGA1UEAwwSU2lnbmFsRGVzayBUZXN0IENB',
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAl7wr6zmxyvZWEM64yKkx',
  'ah8eRF2C51ktUl+EkG6uCiHuY8vYaP8wzjx6FXVWJxixDFDABc6R6xk/FYxBmA7S',
  '9FuNwUgaiKdv7IgWWhwzqZNYr28t5thJz3MufATRNOMwAyQGaOWZrO8+DiYY58W/',
  'DYWX2ozwo1h0cg0BASTm1wLpoYkBhzURFdUXmrbDwhia3TrijrtdwE5R3TwUY9IO',
  'oYyuk9fv0tjJV4ag6PDqUnZ46N5Ju5BcFSG4AK3BJz95tCjIIWGQ20QCQiKAA5wO',
  'qNli89kuLQCwZJ5K3F9dxnWyLEOu/S2F/Ph/LZ9iPkJyKkXON0mdR+tFdC48Q5DN',
  'LwIDAQABo1MwUTAdBgNVHQ4EFgQUPQQSEZO0rOhv6jX86SBSgCjtsF8wHwYDVR0j',
  'BBgwFoAUPQQSEZO0rOhv6jX86SBSgCjtsF8wDwYDVR0TAQH/BAUwAwEB/zANBgkq',
  'hkiG9w0BAQsFAAOCAQEAjIxtPruPynP1nF/F2yDMhthkJnANU0eCfvxcms7asEuh',
  'ljHajwhwdVXCy1FRuq6daDjpW25weNUl1VhhS3MYjn04WTJ2TpZ59LkfA7slsb+k',
  'QcpJLP8wzeFvRiPCgCyfKW70Cd8LQ3hScNRBNRp7GCzDhY5UoO/v2LqVb3GkTkEU',
  'Cx12TacOW4SDuS1AOWCbaA7/lbRvG4NwCpC8znyjL3Vm+D1SSaroi5sgp2Nlh/KF',
  'Z0T1v63Br55tuYINJaYwI6bjDKzTJ0s6XQqOZl0jq6YPVwSI2MZI4y7l3S5gTTvG',
  'r3BzCt9dh1A3tLRFPSZix5FRZ6AJ2N7bj2rUO7tI4w==',
  '-----END CERTIFICATE-----',
].join('\n')

const tempDir = mkdtempSync(path.join(tmpdir(), 'signaldesk-tls-'))
const caFile = path.join(tempDir, 'ca.pem')
writeFileSync(caFile, `${TEST_CA}\n`, 'utf8')

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true })
})

function expectTlsConfigError(fn: () => unknown, pattern: RegExp): DatabaseTlsConfigError {
  let thrown: unknown
  try {
    fn()
  } catch (err) {
    thrown = err
  }
  expect(thrown).toBeInstanceOf(DatabaseTlsConfigError)
  expect((thrown as Error).message).toMatch(pattern)
  return thrown as DatabaseTlsConfigError
}

/** Effective SSL option node-postgres derives from the config we hand it. */
function effectivePgSsl(connectionString: string, ssl: false | Record<string, unknown>): unknown {
  const client = new pg.Client({ connectionString, ssl } as pg.ClientConfig)
  return (client as unknown as { connectionParameters: { ssl: unknown } }).connectionParameters.ssl
}

describe('database TLS policy: local development connections', () => {
  it('keeps the documented localhost connection on plaintext', () => {
    const url = 'postgresql://signaldesk:signaldesk@localhost:5432/signaldesk'
    expect(resolveDatabaseConnection(url, {})).toEqual({ connectionString: url, ssl: false, host: 'localhost' })
  })

  it('treats the IPv4 loopback address 127.0.0.1 as local', () => {
    const url = 'postgresql://signaldesk:signaldesk@127.0.0.1:5432/signaldesk'
    expect(resolveDatabaseConnection(url, {})).toEqual({ connectionString: url, ssl: false, host: '127.0.0.1' })
  })

  it('treats the IPv6 loopback address [::1] as local', () => {
    const url = 'postgresql://signaldesk:signaldesk@[::1]:5432/signaldesk'
    expect(resolveDatabaseConnection(url, {})).toEqual({ connectionString: url, ssl: false, host: '::1' })
  })

  it('matches loopback names case-insensitively', () => {
    const url = 'postgresql://signaldesk:signaldesk@LOCALHOST:5432/signaldesk'
    expect(resolveDatabaseConnection(url, {}).ssl).toBe(false)
  })

  it('does not extend the exception to other 127/8 addresses or lookalike names', () => {
    for (const host of ['127.0.0.2', 'localhost.localdomain', 'localhost.example.com', '127.0.0.1.example.com']) {
      const resolved = resolveDatabaseConnection(`postgresql://u:p@${host}:5432/signaldesk`, {})
      expect(resolved.ssl, host).toEqual({ rejectUnauthorized: true })
    }
  })

  it('ignores CA settings for local plaintext connections', () => {
    const url = 'postgresql://signaldesk:signaldesk@localhost:5432/signaldesk'
    const resolved = resolveDatabaseConnection(url, {
      DATABASE_SSL_CA: TEST_CA,
      DATABASE_SSL_CA_FILE: path.join(tempDir, 'does-not-exist.pem'),
    })
    expect(resolved.ssl).toBe(false)
  })
})

describe('database TLS policy: remote PostgreSQL connections', () => {
  it('requires verified TLS for a remote host and keeps the connection string intact', () => {
    const url = 'postgresql://app:secret@db.example.com:5432/signaldesk?application_name=signaldesk'
    const resolved = resolveDatabaseConnection(url, {})
    expect(resolved.connectionString).toBe(url)
    expect(resolved.host).toBe('db.example.com')
    // Exact match also asserts there is no checkServerIdentity override.
    expect(resolved.ssl).toEqual({ rejectUnauthorized: true })
  })

  it('requires verified TLS for Render-hosted PostgreSQL without disabling validation', () => {
    const url = 'postgresql://app:secret@dpg-abc123-a.oregon-postgres.render.com:5432/signaldesk'
    const resolved = resolveDatabaseConnection(url, {})
    expect(resolved.host).toBe('dpg-abc123-a.oregon-postgres.render.com')
    expect(resolved.ssl).toEqual({ rejectUnauthorized: true })
    expect((resolved.ssl as { rejectUnauthorized: boolean }).rejectUnauthorized).toBe(true)
  })

  it('treats unrelated hostnames containing render.com as ordinary remote hosts', () => {
    for (const host of [
      'render.com',
      'render.com.evil.example',
      'evil-render.com.attacker.example',
      'notrender.com',
      'dpg-abc-a.render.com.attacker.example',
      'localhost.render.com',
    ]) {
      const resolved = resolveDatabaseConnection(`postgresql://app:secret@${host}:5432/signaldesk`, {})
      expect(resolved.host, host).toBe(host)
      expect(resolved.ssl, host).toEqual({ rejectUnauthorized: true })
    }
  })

  it('bases the decision on the parsed host, not on credentials that contain a loopback name', () => {
    const url = 'postgresql://localhost:secret@db.example.com:5432/signaldesk'
    const resolved = resolveDatabaseConnection(url, {})
    expect(resolved.host).toBe('db.example.com')
    expect(resolved.ssl).toEqual({ rejectUnauthorized: true })
  })
})

describe('database TLS policy: optional trusted CA', () => {
  it('adds DATABASE_SSL_CA (PEM text) to the verified remote TLS options', () => {
    const resolved = resolveDatabaseConnection('postgresql://app:secret@db.example.com:5432/signaldesk', {
      DATABASE_SSL_CA: `  ${TEST_CA}\n`,
    })
    expect(resolved.ssl).toEqual({ rejectUnauthorized: true, ca: TEST_CA })
  })

  it('reads DATABASE_SSL_CA_FILE from disk for remote connections', () => {
    const resolved = resolveDatabaseConnection('postgresql://app:secret@db.example.com:5432/signaldesk', {
      DATABASE_SSL_CA_FILE: caFile,
    })
    expect(resolved.ssl).toEqual({ rejectUnauthorized: true, ca: TEST_CA })
  })

  it('treats blank CA variables as unset', () => {
    const resolved = resolveDatabaseConnection('postgresql://app:secret@db.example.com:5432/signaldesk', {
      DATABASE_SSL_CA: '   ',
      DATABASE_SSL_CA_FILE: '',
    })
    expect(resolved.ssl).toEqual({ rejectUnauthorized: true })
  })

  it('rejects setting both CA variables at once on a remote connection', () => {
    expectTlsConfigError(
      () =>
        resolveDatabaseConnection('postgresql://app:secret@db.example.com:5432/signaldesk', {
          DATABASE_SSL_CA: TEST_CA,
          DATABASE_SSL_CA_FILE: caFile,
        }),
      /Set only one of DATABASE_SSL_CA or DATABASE_SSL_CA_FILE/,
    )
  })

  it('reports an unreadable CA file without echoing the path or credentials', () => {
    const missing = path.join(tempDir, 'missing-secret-path.pem')
    const error = expectTlsConfigError(
      () =>
        resolveDatabaseConnection('postgresql://app:super-secret-password@db.example.com:5432/signaldesk', {
          DATABASE_SSL_CA_FILE: missing,
        }),
      /Could not read DATABASE_SSL_CA_FILE \(ENOENT\)/,
    )
    expect(error.message).not.toContain('missing-secret-path')
    expect(error.message).not.toContain('super-secret-password')
  })

  it('rejects CA material that is not PEM encoded', () => {
    const badFile = path.join(tempDir, 'not-a-cert.pem')
    writeFileSync(badFile, 'this is not a certificate', 'utf8')

    expectTlsConfigError(
      () =>
        resolveDatabaseConnection('postgresql://app:secret@db.example.com:5432/signaldesk', {
          DATABASE_SSL_CA: 'not-a-certificate',
        }),
      /DATABASE_SSL_CA must contain a PEM-encoded CA certificate/,
    )
    expectTlsConfigError(
      () =>
        resolveDatabaseConnection('postgresql://app:secret@db.example.com:5432/signaldesk', {
          DATABASE_SSL_CA_FILE: badFile,
        }),
      /DATABASE_SSL_CA_FILE must contain a PEM-encoded CA certificate/,
    )
  })
})

describe('database TLS policy: invalid configuration', () => {
  it('rejects a missing or blank DATABASE_URL', () => {
    expectTlsConfigError(() => resolveDatabaseConnection('', {}), /DATABASE_URL is not set/)
    expectTlsConfigError(() => resolveDatabaseConnection('   ', {}), /DATABASE_URL is not set/)
  })

  it('rejects malformed URLs with a sanitised error', () => {
    const error = expectTlsConfigError(
      () => resolveDatabaseConnection('postgresql://user:super-secret-password@[broken/db', {}),
      /not a valid postgres:\/\/ or postgresql:\/\/ URL/,
    )
    expect(error.message).not.toContain('super-secret-password')
    expect(error.message).not.toContain('broken')
    expectTlsConfigError(() => resolveDatabaseConnection('not a url', {}), /not a valid postgres:\/\/ or postgresql:\/\/ URL/)
  })

  it('rejects non-PostgreSQL schemes without echoing credentials', () => {
    const error = expectTlsConfigError(
      () => resolveDatabaseConnection('mysql://user:super-secret-password@db.example.com:3306/db', {}),
      /must use the postgres:\/\/ or postgresql:\/\/ scheme/,
    )
    expect(error.message).not.toContain('super-secret-password')
  })

  it('rejects a URL without an explicit host', () => {
    expectTlsConfigError(() => resolveDatabaseConnection('postgresql:///signaldesk', {}), /must include a host/)
    expectTlsConfigError(() => resolveDatabaseConnection('postgres:/signaldesk', {}), /must include a host/)
  })
})

describe('database TLS policy: TLS parameters in DATABASE_URL are rejected', () => {
  const remoteBase = 'postgresql://app:super-secret-password@db.example.com:5432/signaldesk'
  const localBase = 'postgresql://signaldesk:signaldesk@localhost:5432/signaldesk'

  const cases: Array<[string, RegExp]> = [
    ['sslmode=disable', /"sslmode"/],
    ['sslmode=no-verify', /"sslmode"/],
    ['sslmode=prefer', /"sslmode"/],
    ['sslmode=require', /"sslmode"/],
    ['sslmode=verify-ca', /"sslmode"/],
    ['sslmode=verify-full', /"sslmode"/],
    ['ssl=0', /"ssl"/],
    ['ssl=false', /"ssl"/],
    ['ssl=no-verify', /"ssl"/],
    ['ssl=true', /"ssl"/],
    ['sslrootcert=/tmp/root.pem', /"sslrootcert"/],
    ['sslcert=/tmp/client.pem', /"sslcert"/],
    ['sslkey=/tmp/client.key', /"sslkey"/],
    ['uselibpqcompat=true&sslmode=require', /"uselibpqcompat"/],
    ['sslnegotiation=direct', /"sslnegotiation"/],
    ['application_name=signaldesk&sslmode=disable', /"sslmode"/],
    ['%73slmode=disable', /"sslmode"/],
    ['SSLMode=disable', /"sslmode"/],
    ['SSL=0', /"ssl"/],
  ]

  for (const base of [remoteBase, localBase]) {
    const scope = base === remoteBase ? 'remote' : 'loopback'
    it.each(cases)(`rejects %s on a ${scope} URL instead of letting it override TLS`, (query, expectedParam) => {
      const error = expectTlsConfigError(
        () => resolveDatabaseConnection(`${base}?${query}`, {}),
        /DATABASE_URL must not contain the .* query parameter/,
      )
      expect(error.message).toMatch(expectedParam)
      expect(error.message).not.toContain('super-secret-password')
      expect(error.message).not.toContain('signaldesk:signaldesk')
    })
  }

  it('still allows unrelated (non-TLS) query parameters', () => {
    const url = `${remoteBase}?application_name=signaldesk&connect_timeout=5`
    const resolved = resolveDatabaseConnection(url, {})
    expect(resolved.connectionString).toBe(url)
    expect(resolved.ssl).toEqual({ rejectUnauthorized: true })
  })
})

describe('database TLS policy: node-postgres cannot silently downgrade the resolved policy', () => {
  function withPgSslMode<T>(value: string | undefined, fn: () => T): T {
    const previous = process.env.PGSSLMODE
    if (value === undefined) delete process.env.PGSSLMODE
    else process.env.PGSSLMODE = value
    try {
      return fn()
    } finally {
      if (previous === undefined) delete process.env.PGSSLMODE
      else process.env.PGSSLMODE = previous
    }
  }

  it('keeps verified TLS for remote connections even when PGSSLMODE tries to weaken it', () => {
    const resolved = resolveDatabaseConnection('postgresql://app:secret@db.example.com:5432/signaldesk', {})
    for (const mode of ['disable', 'no-verify', 'prefer', 'require', undefined]) {
      const effective = withPgSslMode(mode, () => effectivePgSsl(resolved.connectionString, resolved.ssl))
      expect(effective, `PGSSLMODE=${String(mode)}`).toEqual({ rejectUnauthorized: true })
    }
  })

  it('keeps the custom CA and verification for Render-style connections under PGSSLMODE=no-verify', () => {
    const resolved = resolveDatabaseConnection(
      'postgresql://app:secret@dpg-abc123-a.oregon-postgres.render.com:5432/signaldesk',
      { DATABASE_SSL_CA: TEST_CA },
    )
    const effective = withPgSslMode('no-verify', () => effectivePgSsl(resolved.connectionString, resolved.ssl))
    expect(effective).toEqual({ rejectUnauthorized: true, ca: TEST_CA })
  })

  it('keeps loopback connections plaintext and explicit even when PGSSLMODE=require', () => {
    const resolved = resolveDatabaseConnection('postgresql://signaldesk:signaldesk@localhost:5432/signaldesk', {})
    const effective = withPgSslMode('require', () => effectivePgSsl(resolved.connectionString, resolved.ssl))
    expect(effective).toBe(false)
  })

  it('never produces an ssl option with rejectUnauthorized disabled', () => {
    const urls = [
      'postgresql://app:secret@db.example.com:5432/signaldesk',
      'postgresql://app:secret@dpg-abc123-a.oregon-postgres.render.com:5432/signaldesk',
      'postgresql://app:secret@render.com.evil.example:5432/signaldesk',
    ]
    for (const url of urls) {
      const resolved = resolveDatabaseConnection(url, { DATABASE_SSL_CA: TEST_CA })
      expect(resolved.ssl).not.toBe(false)
      const ssl = resolved.ssl as { rejectUnauthorized?: unknown; checkServerIdentity?: unknown }
      expect(ssl.rejectUnauthorized, url).toBe(true)
      expect(ssl.checkServerIdentity, url).toBeUndefined()
      expect(Object.keys(ssl).sort(), url).toEqual(['ca', 'rejectUnauthorized'])
    }
  })
})
