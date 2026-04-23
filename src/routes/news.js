const express = require('express');
const router = express.Router();

const NEWS_DOMAINS = [
  'reuters.com', 'bloomberg.com', 'bbc.com', 'apnews.com',
  'wsj.com', 'nytimes.com', 'ft.com', 'cnbc.com',
  'theguardian.com', 'fortune.com',
].join(',');

// GET /api/news?q=AI+layoffs
router.get('/', async (req, res, next) => {
  try {
    const { q } = req.query;
    if (!q) return res.status(400).json({ error: 'Missing required query param: q' });

    const apiKey = process.env.NEWSAPI_KEY;
    if (!apiKey) return res.status(500).json({ error: 'NEWSAPI_KEY is not configured' });

    const from = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const params = new URLSearchParams({
      q,
      domains: NEWS_DOMAINS,
      from,
      sortBy: 'publishedAt',
      searchIn: 'title,description,content',
      language: 'en',
      pageSize: '100',
      apiKey,
    });

    const response = await fetch(`https://newsapi.org/v2/everything?${params}`);
    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json(data);
    }

    res.json(data);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
