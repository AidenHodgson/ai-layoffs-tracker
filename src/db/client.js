const { Pool } = require('pg');

// SUPABASE_URL must be a PostgreSQL connection string, e.g.:
// postgresql://postgres.[ref]:[password]@[host]:[port]/postgres
const pool = new Pool({
  connectionString: process.env.SUPABASE_URL,
  // Supabase requires SSL; rejectUnauthorized: false accepts self-signed certs
  // used by some connection poolers.
  ssl: { rejectUnauthorized: false },
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  console.error('Unexpected pg pool error:', err.message);
});

module.exports = pool;
