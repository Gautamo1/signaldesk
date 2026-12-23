import { config, assertSafeBindHost } from './config.js'
import { pool } from './db/pool.js'
import { migrate } from './db/migrate.js'
import { seedIfEmpty } from './db/seed.js'
import { startMonitor, stopMonitor } from './sim/monitor.js'
import { createApp } from './app.js'

async function main() {
  assertSafeBindHost(config.host, config.allowUnauthenticatedBind)
  await migrate()
  await seedIfEmpty()

  const app = createApp()
  const server = app.listen(config.port, config.host, () => {
    console.log(`[signaldesk] API + SPA listening on http://${config.host}:${config.port}`)
    if (config.host === '127.0.0.1' || config.host === 'localhost' || config.host === '::1') {
      console.log('[signaldesk] bound to loopback only (single-user demo, no authentication)')
    } else {
      console.warn('[signaldesk] WARNING: listening on a non-loopback interface without authentication')
    }
  })
  startMonitor(20_000)

  const shutdown = (signal: string) => {
    console.log(`[signaldesk] ${signal} received, shutting down`)
    stopMonitor()
    server.close(() => {
      void pool.end().then(() => process.exit(0))
    })
    setTimeout(() => process.exit(1), 8000).unref()
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}

main().catch((err) => {
  console.error('[signaldesk] fatal startup error:', err instanceof Error ? err.message : err)
  process.exit(1)
})
