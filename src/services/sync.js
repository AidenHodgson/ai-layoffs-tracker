const Anthropic = require('@anthropic-ai/sdk');

const VALID_SECTORS = ['tech', 'finance', 'media', 'retail', 'manufacturing', 'healthcare', 'other'];
const VALID_CONFIDENCE = ['high', 'medium', 'low'];

const SYNC_PROMPT = `Search the web for recent news (last 30 days) about layoffs at companies where \
AI automation, AI replacing workers, or AI-driven restructuring was explicitly cited as a cause \
or contributing factor.

For each layoff event you find, extract:
- company: string (company name)
- headline: string (article headline)
- source: string (publication / news outlet name)
- date: string (YYYY-MM-DD format — use the article's publication date)
- jobs_lost: integer (exact number if reported; best estimate if approximate; 0 if completely unknown)
- sector: string (MUST be exactly one of: tech, finance, media, retail, manufacturing, healthcare, other)
- summary: string (2-3 sentences describing the layoff and AI's cited role)
- confidence: string (MUST be exactly one of: high = exact numbers officially confirmed; medium = estimated or reported range; low = vague or unconfirmed)
- url: string (full article URL — use null if unavailable)

After completing all searches, respond with ONLY a valid JSON array containing these objects. \
No markdown code fences, no explanation, no preamble — just the raw JSON array starting with [ \
and ending with ]. If no events are found, return an empty array [].`;

/**
 * Extract a JSON array from Claude's text response.
 * Handles cases where Claude wraps output in a markdown code block.
 */
function extractJSON(text) {
  const trimmed = text.trim();

  // Best case: the whole response is already a JSON array
  if (trimmed.startsWith('[')) {
    try { return JSON.parse(trimmed); } catch (_) {}
  }

  // Unwrap ```json ... ``` or ``` ... ``` fences
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) {
    try { return JSON.parse(fenced[1].trim()); } catch (_) {}
  }

  // Last resort: find the first [ … ] span in the text
  const bracket = trimmed.match(/\[[\s\S]*\]/);
  if (bracket) {
    try { return JSON.parse(bracket[0]); } catch (_) {}
  }

  return [];
}

/**
 * Coerce and validate a raw AI event object into a clean DB-ready shape.
 */
function normalizeEvent(raw) {
  const sector = VALID_SECTORS.includes(raw.sector) ? raw.sector : 'other';
  const confidence = VALID_CONFIDENCE.includes(raw.confidence) ? raw.confidence : 'low';
  const jobsLost = Math.max(0, parseInt(raw.jobs_lost) || 0);

  // Validate / default the date to today if malformed
  let date = raw.date;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(String(date))) {
    date = new Date().toISOString().split('T')[0];
  }

  return {
    company: String(raw.company || '').trim(),
    headline: String(raw.headline || '').trim(),
    source: String(raw.source || '').trim(),
    date,
    jobs_lost: jobsLost,
    sector,
    summary: String(raw.summary || '').trim() || null,
    confidence,
    url: raw.url || null,
  };
}

/**
 * Return true if a layoff_event row already exists for the same company
 * within a ±30-day window around `date`.
 */
async function isDuplicate(pool, company, date) {
  const { rowCount } = await pool.query(
    `SELECT 1 FROM layoff_events
     WHERE LOWER(company) = LOWER($1)
       AND ABS(date::date - $2::date) <= 30
     LIMIT 1`,
    [company, date],
  );
  return rowCount > 0;
}

/**
 * Fetch AI-driven layoff events from the web via the Anthropic API,
 * deduplicate against the existing DB, insert new rows, and return a diff.
 *
 * @param {import('pg').Pool} pool
 */
async function syncLayoffs(pool) {
  const client = new Anthropic();

  // --- 1. Fetch events from the Anthropic API with web search enabled ---
  let rawEvents = [];
  let response;
  try {
    response = await client.messages.create({
      model: 'claude-opus-4-7',
      max_tokens: 8192,
      tools: [{ type: 'web_search_20260209', name: 'web_search' }],
      messages: [{ role: 'user', content: SYNC_PROMPT }],
    });
  } catch (err) {
    throw new Error(`Anthropic API call failed: ${err.message}`);
  }

  // The final content block after tool use is the text response
  const textBlock = response.content.find((b) => b.type === 'text');
  if (textBlock) {
    rawEvents = extractJSON(textBlock.text);
  }

  if (!Array.isArray(rawEvents)) rawEvents = [];

  // --- 2. Deduplicate and insert ---
  const added = [];
  const skipped = [];

  for (const raw of rawEvents) {
    if (!raw || typeof raw !== 'object') continue;

    if (!raw.company || !raw.headline) {
      skipped.push({ raw, reason: 'Missing required fields (company, headline)' });
      continue;
    }

    const event = normalizeEvent(raw);

    if (await isDuplicate(pool, event.company, event.date)) {
      skipped.push({ company: event.company, date: event.date, reason: 'Duplicate: same company within 30 days' });
      continue;
    }

    const { rows } = await pool.query(
      `INSERT INTO layoff_events
         (headline, source, date, jobs_lost, company, sector, summary, confidence, url, verified)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, false)
       RETURNING *`,
      [
        event.headline, event.source, event.date, event.jobs_lost,
        event.company, event.sector, event.summary, event.confidence, event.url,
      ],
    );
    added.push(rows[0]);
  }

  // --- 3. Refresh tracker_meta ---
  await pool.query(
    `UPDATE tracker_meta
     SET total_jobs_all_time = (SELECT COALESCE(SUM(jobs_lost), 0) FROM layoff_events),
         article_count       = (SELECT COUNT(*) FROM layoff_events),
         last_fetched        = NOW()
     WHERE id = 1`,
  );

  return {
    added,
    skipped,
    summary: {
      total_found: rawEvents.length,
      added: added.length,
      skipped: skipped.length,
      synced_at: new Date().toISOString(),
    },
  };
}

module.exports = { syncLayoffs };
