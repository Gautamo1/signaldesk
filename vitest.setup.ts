// Unit tests import route modules (and therefore the PostgreSQL pool) without a
// live database. Give the pool a deterministic local placeholder so `npm test`
// never depends on, or connects to, whatever DATABASE_URL is exported in the
// developer's shell. Integration tests run with their own config and set
// DATABASE_URL from TEST_DATABASE_URL.
process.env.DATABASE_URL = 'postgresql://signaldesk:signaldesk@localhost:5432/signaldesk'
