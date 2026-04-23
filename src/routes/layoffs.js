const express = require('express');
const router = express.Router();
const pool = require('../db/client');
const { syncLayoffs } = require('../services/sync');

const VALID_SECTORS = ['tech', 'finance', 'media', 'retail', 'manufacturing', 'healthcare', 'other'];
const VALID_CONFIDENCE = ['high', 'medium', 'low'];

// ------------------------------------------------------------------
// GET /api/layoffs
// Query params:
//   ?sector=tech|finance|media|retail|manufacturing|healthcare|other
//   ?sort=date (default) | jobs
// ------------------------------------------------------------------
router.get('/', async (req, res, next) => {
  try {
    const { sector, sort } = req.query;
    const params = [];
    let query = 'SELECT * FROM layoff_events WHERE 1=1';

    if (sector) {
      if (!VALID_SECTORS.includes(sector)) {
        return res.status(400).json({
          error: `Invalid sector. Valid values: ${VALID_SECTORS.join(', ')}`,
        });
      }
      params.push(sector);
      query += ` AND sector = $${params.length}`;
    }

    query += sort === 'jobs' ? ' ORDER BY jobs_lost DESC' : ' ORDER BY date DESC';

    const { rows, rowCount } = await pool.query(query, params);
    res.json({ data: rows, count: rowCount });
  } catch (err) {
    next(err);
  }
});

// ------------------------------------------------------------------
// GET /api/layoffs/stats
// Returns aggregate metrics computed live from layoff_events,
// plus last_updated from tracker_meta.
// NOTE: must be defined before /:id to avoid route shadowing.
// ------------------------------------------------------------------
router.get('/stats', async (req, res, next) => {
  try {
    const [statsRes, metaRes] = await Promise.all([
      pool.query(`
        SELECT
          COALESCE(SUM(jobs_lost), 0)::bigint   AS total_jobs,
          COUNT(*)::bigint                       AS article_count,
          COUNT(DISTINCT company)::bigint        AS company_count,
          COALESCE(AVG(jobs_lost), 0)            AS avg_jobs_per_event
        FROM layoff_events
      `),
      pool.query('SELECT last_fetched FROM tracker_meta WHERE id = 1'),
    ]);

    const s = statsRes.rows[0];
    const m = metaRes.rows[0];

    res.json({
      total_jobs: Number(s.total_jobs),
      article_count: Number(s.article_count),
      company_count: Number(s.company_count),
      avg_jobs_per_event: parseFloat(Number(s.avg_jobs_per_event).toFixed(1)),
      last_updated: m?.last_fetched ?? null,
    });
  } catch (err) {
    next(err);
  }
});

// ------------------------------------------------------------------
// POST /api/layoffs/sync
// Triggers a fresh fetch from the Anthropic API (web search),
// deduplicates against existing records, inserts new ones.
// NOTE: must be defined before /:id.
// ------------------------------------------------------------------
router.post('/sync', async (req, res, next) => {
  try {
    const result = await syncLayoffs(pool);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ------------------------------------------------------------------
// POST /api/layoffs
// Insert one or many layoff events.
// Body: single object OR array of objects.
// ------------------------------------------------------------------
router.post('/', async (req, res, next) => {
  try {
    const body = req.body;
    if (!body) return res.status(400).json({ error: 'Request body is required' });

    const events = Array.isArray(body) ? body : [body];
    if (events.length === 0) return res.status(400).json({ error: 'No events provided' });

    const inserted = [];
    const errors = [];

    for (const ev of events) {
      const { headline, source, date, jobs_lost, company, sector, summary, confidence, url, verified } = ev;

      // Required fields
      const missing = ['headline', 'source', 'date', 'company', 'sector', 'confidence']
        .filter((f) => !ev[f]);
      if (missing.length) {
        errors.push({ input: ev, error: `Missing required fields: ${missing.join(', ')}` });
        continue;
      }

      if (!VALID_SECTORS.includes(sector)) {
        errors.push({ input: ev, error: `Invalid sector "${sector}". Valid: ${VALID_SECTORS.join(', ')}` });
        continue;
      }
      if (!VALID_CONFIDENCE.includes(confidence)) {
        errors.push({ input: ev, error: `Invalid confidence "${confidence}". Valid: ${VALID_CONFIDENCE.join(', ')}` });
        continue;
      }

      const { rows } = await pool.query(
        `INSERT INTO layoff_events
           (headline, source, date, jobs_lost, company, sector, summary, confidence, url, verified)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING *`,
        [
          headline, source, date,
          jobs_lost != null ? parseInt(jobs_lost) : 0,
          company, sector,
          summary ?? null,
          confidence,
          url ?? null,
          verified ?? false,
        ],
      );
      inserted.push(rows[0]);
    }

    // 201 all ok, 207 partial, 400 all failed
    const status = errors.length === 0 ? 201 : inserted.length === 0 ? 400 : 207;
    res.status(status).json({ inserted, errors });
  } catch (err) {
    next(err);
  }
});

// ------------------------------------------------------------------
// PUT /api/layoffs/:id
// Update any subset of writable fields on a record.
// ------------------------------------------------------------------
router.put('/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const updates = req.body;

    if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
      return res.status(400).json({ error: 'Request body must be a JSON object' });
    }

    const ALLOWED = ['headline', 'source', 'date', 'jobs_lost', 'company', 'sector', 'summary', 'confidence', 'url', 'verified'];
    const fields = Object.keys(updates).filter((k) => ALLOWED.includes(k));

    if (fields.length === 0) {
      return res.status(400).json({ error: `No valid fields to update. Allowed: ${ALLOWED.join(', ')}` });
    }

    if (updates.sector && !VALID_SECTORS.includes(updates.sector)) {
      return res.status(400).json({ error: `Invalid sector "${updates.sector}"` });
    }
    if (updates.confidence && !VALID_CONFIDENCE.includes(updates.confidence)) {
      return res.status(400).json({ error: `Invalid confidence "${updates.confidence}"` });
    }

    const setClauses = fields.map((f, i) => `${f} = $${i + 1}`).join(', ');
    const values = [...fields.map((f) => updates[f]), id];

    const { rows, rowCount } = await pool.query(
      `UPDATE layoff_events SET ${setClauses} WHERE id = $${values.length} RETURNING *`,
      values,
    );

    if (rowCount === 0) return res.status(404).json({ error: 'Record not found' });
    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
});

// ------------------------------------------------------------------
// DELETE /api/layoffs/:id
// Soft-delete: sets verified = false (does not remove the row).
// ------------------------------------------------------------------
router.delete('/:id', async (req, res, next) => {
  try {
    const { id } = req.params;

    const { rows, rowCount } = await pool.query(
      'UPDATE layoff_events SET verified = false WHERE id = $1 RETURNING *',
      [id],
    );

    if (rowCount === 0) return res.status(404).json({ error: 'Record not found' });
    res.json({ message: 'Record soft-deleted (verified set to false)', record: rows[0] });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
