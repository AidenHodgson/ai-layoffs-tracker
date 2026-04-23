# AI Layoffs Tracker — Backend API

A Node.js / Express REST API that tracks AI-driven layoffs. Events are stored in Supabase (PostgreSQL via `pg`). The `/sync` endpoint uses the Anthropic API with live web search to automatically discover and import new events.

---

## Prerequisites

- Node.js ≥ 18
- A [Supabase](https://supabase.com) project
- An [Anthropic API key](https://console.anthropic.com)

---

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

```bash
cp .env.example .env
```

Open `.env` and fill in the values (see **Environment Variables** below).

### 3. Run the database schema

In your Supabase project, open the **SQL Editor** and paste the contents of `db/schema.sql`, then click **Run**. This creates the `layoff_events` and `tracker_meta` tables with the correct constraints and indexes.

### 4. Start the server

```bash
# Development (auto-restarts on file changes)
npm run dev

# Production
npm start
```

The API will be available at `http://localhost:3000` (or the port you set).

---

## Environment Variables

| Variable | Description |
|---|---|
| `SUPABASE_URL` | **PostgreSQL connection string** from Supabase → Project Settings → Database → "Direct connection" URI. Example: `postgresql://postgres.xxxx:pass@aws-0-us-east-1.pooler.supabase.com:6543/postgres` |
| `SUPABASE_KEY` | Supabase anon or service-role key (kept for future use; not required for pg direct connection) |
| `ANTHROPIC_API_KEY` | Anthropic API key — required for `POST /api/layoffs/sync` |
| `PORT` | HTTP port (default `3000`) |

---

## API Reference

Base path: `/api/layoffs`

---

### `GET /api/layoffs`

Returns all layoff events, newest first.

**Query parameters**

| Param | Type | Description |
|---|---|---|
| `sector` | string | Filter by sector. One of: `tech`, `finance`, `media`, `retail`, `manufacturing`, `healthcare`, `other` |
| `sort` | string | `date` (default) or `jobs` (descending by `jobs_lost`) |

**Example**

```
GET /api/layoffs?sector=tech&sort=jobs
```

**Response `200`**

```json
{
  "data": [ { ...event } ],
  "count": 42
}
```

---

### `GET /api/layoffs/stats`

Returns aggregate statistics computed from all records.

**Response `200`**

```json
{
  "total_jobs": 125400,
  "article_count": 87,
  "company_count": 53,
  "avg_jobs_per_event": 1441.4,
  "last_updated": "2025-04-21T14:30:00.000Z"
}
```

---

### `POST /api/layoffs`

Insert one or many layoff events. Body can be a single object or an array.

**Required fields:** `headline`, `source`, `date` (YYYY-MM-DD), `company`, `sector`, `confidence`

**Optional fields:** `jobs_lost` (default `0`), `summary`, `url`, `verified` (default `false`)

**`sector` values:** `tech` · `finance` · `media` · `retail` · `manufacturing` · `healthcare` · `other`

**`confidence` values:** `high` · `medium` · `low`

**Example body (single)**

```json
{
  "headline": "Acme Corp cuts 500 jobs citing AI automation",
  "source": "Reuters",
  "date": "2025-04-15",
  "jobs_lost": 500,
  "company": "Acme Corp",
  "sector": "tech",
  "summary": "Acme Corp announced 500 layoffs, attributing the decision to the deployment of AI tools that automate customer support tasks.",
  "confidence": "high",
  "url": "https://reuters.com/..."
}
```

**Example body (array)**

```json
[
  { "headline": "...", ... },
  { "headline": "...", ... }
]
```

**Response `201`** (all succeeded) / **`207`** (partial) / **`400`** (all failed)

```json
{
  "inserted": [ { ...event } ],
  "errors":   [ { "input": { ... }, "error": "Missing required fields: ..." } ]
}
```

---

### `PUT /api/layoffs/:id`

Update any writable fields on an existing event. Send only the fields you want to change.

**Updatable fields:** `headline`, `source`, `date`, `jobs_lost`, `company`, `sector`, `summary`, `confidence`, `url`, `verified`

**Example body**

```json
{
  "jobs_lost": 750,
  "verified": true
}
```

**Response `200`** — the updated record

**Response `404`** — event not found

---

### `DELETE /api/layoffs/:id`

Soft-deletes an event by setting `verified = false`. The record is not removed from the database.

**Response `200`**

```json
{
  "message": "Record soft-deleted (verified set to false)",
  "record": { ...event }
}
```

**Response `404`** — event not found

---

### `POST /api/layoffs/sync`

Triggers a live fetch from the Anthropic API (`claude-opus-4-7`) with web search enabled. Claude searches the web for recent AI-related layoff news, structures the results as JSON, and the API deduplicates them before inserting new records.

**Deduplication rule:** a new event is skipped if an existing record has the same company (case-insensitive) and a date within ±30 days.

No request body required.

**Response `200`**

```json
{
  "added": [ { ...event }, ... ],
  "skipped": [
    { "company": "Acme", "date": "2025-04-10", "reason": "Duplicate: same company within 30 days" }
  ],
  "summary": {
    "total_found": 12,
    "added": 9,
    "skipped": 3,
    "synced_at": "2025-04-21T14:30:00.000Z"
  }
}
```

---

## Data Schema

### `layoff_events`

| Column | Type | Notes |
|---|---|---|
| `id` | UUID | Auto-generated primary key |
| `headline` | TEXT | Article headline |
| `source` | TEXT | Publication name |
| `date` | DATE | Layoff announcement date |
| `jobs_lost` | INTEGER | Number of jobs cut (0 if unknown) |
| `company` | TEXT | Company name |
| `sector` | TEXT | One of the 7 sector values |
| `summary` | TEXT | 2–3 sentence description |
| `confidence` | TEXT | `high`, `medium`, or `low` |
| `url` | TEXT | Source article URL (nullable) |
| `created_at` | TIMESTAMPTZ | Row creation timestamp |
| `verified` | BOOLEAN | Manual verification flag (default `false`) |

### `tracker_meta`

| Column | Type | Notes |
|---|---|---|
| `id` | INTEGER | Always `1` (single row) |
| `total_jobs_all_time` | INTEGER | Sum of all `jobs_lost` |
| `last_fetched` | TIMESTAMPTZ | When `/sync` last ran |
| `article_count` | INTEGER | Total number of events |

---

## CORS

The API allows cross-origin requests from:

- Any `*.beehiiv.com` subdomain (and `beehiiv.com` itself)
- `http://localhost:<any port>`
- `http://127.0.0.1:<any port>`

All other origins receive a `403 CORS` error.

---

## Project Structure

```
.
├── src/
│   ├── index.js            # Express app entry point
│   ├── db/
│   │   └── client.js       # pg Pool connection
│   ├── routes/
│   │   └── layoffs.js      # All /api/layoffs route handlers
│   └── services/
│       └── sync.js         # Anthropic API sync + deduplication logic
├── db/
│   └── schema.sql          # SQL to run once in Supabase
├── .env.example
├── package.json
└── README.md
```
