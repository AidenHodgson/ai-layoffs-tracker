require('dotenv').config();
const express = require('express');
const cors = require('cors');
const layoffsRouter = require('./routes/layoffs');
const newsRouter = require('./routes/news');

const app = express();
const PORT = process.env.PORT || 3000;

// ------------------------------------------------------------------
// CORS — allow beehiiv domains (any subdomain) and localhost
// ------------------------------------------------------------------
const ALLOWED_ORIGINS = [
  /^https?:\/\/(www\.)?beehiiv\.com$/,
  /^https?:\/\/[a-z0-9-]+\.beehiiv\.com$/,
  /^https?:\/\/localhost(:\d+)?$/,
  /^http:\/\/127\.0\.0\.1(:\d+)?$/,
];

app.use(
  cors({
    origin(origin, callback) {
      // Allow server-to-server requests that send no Origin header
      if (!origin) return callback(null, true);
      if (ALLOWED_ORIGINS.some((re) => re.test(origin))) return callback(null, true);
      callback(Object.assign(new Error(`CORS: origin "${origin}" not allowed`), { status: 403 }));
    },
    credentials: true,
  }),
);

app.use(express.json({ limit: '1mb' }));

// ------------------------------------------------------------------
// Routes
// ------------------------------------------------------------------
app.get('/health', (_req, res) => res.json({ status: 'ok', ts: new Date().toISOString() }));
app.use('/api/layoffs', layoffsRouter);
app.use('/api/news', newsRouter);

// ------------------------------------------------------------------
// Error handlers
// ------------------------------------------------------------------
app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.message || 'Internal server error' });
});

// ------------------------------------------------------------------
// Start
// ------------------------------------------------------------------
app.listen(PORT, () => {
  console.log(`AI Layoffs Tracker API listening on port ${PORT}`);
});

module.exports = app;
