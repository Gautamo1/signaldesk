import 'dotenv/config'

export const config = {
  port: Number(process.env.PORT || 4000),
  /** Interface to bind. Defaults to loopback because there is no auth layer. */
  host: (process.env.HOST || '127.0.0.1').trim(),
  /** Explicit opt-in required to listen on a non-loopback interface. */
  allowUnauthenticatedBind: (process.env.ALLOW_UNAUTHENTICATED_BIND ?? 'false').toLowerCase() === 'true',
  databaseUrl: process.env.DATABASE_URL ?? '',
  /** Artificial latency (ms) added to every /api response — for slow-network QA. */
  simulateLatencyMs: Math.max(0, Number(process.env.SIMULATE_LATENCY_MS || 0)),
  seedOnEmpty: (process.env.SEED_ON_EMPTY ?? 'true') !== 'false',
  isProd: process.env.NODE_ENV === 'production',
}

/** True only for addresses that are unreachable from other machines. */
export function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '')
  return h === 'localhost' || h === '::1' || h === '127.0.0.1' || h.startsWith('127.')
}

/**
 * SignalDesk is a single-user demo with no authentication. Binding it to a
 * routable interface without authentication would expose every write route
 * (including destructive deletes) to the network, so require an explicit
 * opt-in. When deploying behind an authenticating reverse proxy, set
 * `HOST=0.0.0.0` and `ALLOW_UNAUTHENTICATED_BIND=true`.
 */
export function assertSafeBindHost(host: string, allowNonLoopback: boolean): void {
  if (!isLoopbackHost(host) && !allowNonLoopback) {
    throw new Error(
      `Refusing to bind to non-loopback host "${host}" without authentication. ` +
        'Use HOST=127.0.0.1 (default), or put SignalDesk behind an authenticating proxy ' +
        'and explicitly set ALLOW_UNAUTHENTICATED_BIND=true.',
    )
  }
}
