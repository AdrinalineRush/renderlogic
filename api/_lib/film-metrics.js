'use strict';
const { digest, random, retry, filmSources } = require('./common');

const origins = new Map([
  ['https://www.achuvijayan.com', 'portfolio'],
  ['https://www.renderlogic.in', 'studio'],
]);
// The first four describe the partnership page on each site. The rest belong to the portfolio
// alone and stay separate, so opening a guide never looks like a partnership page view.
const events = ['views', 'whatsapp', 'calls', 'starts'];
const portfolioEvents = ['guideViews', 'guideCalls', 'homeWhatsapp', 'homeEmails'];
const day = 86400000;
const offset = 330 * 60000;
const dateIST = (now) => new Date(now + offset).toISOString().slice(0, 10);

// This guard is per warm instance. Discard the salt and all keys together each minute.
// No per-visitor identifier enters the aggregate database, even for rate limiting.
function throttle() {
  let minute, salt;
  const counts = new Map();
  return (headers, now) => {
    const slot = Math.floor(now / 60000);
    if (slot !== minute) {
      counts.clear();
      salt = random();
      minute = slot;
    }
    const address = String(headers['x-vercel-forwarded-for'] || headers['x-real-ip'] || 'unknown')
      .split(',')[0].trim();
    const key = digest(salt + address);
    const count = counts.get(key) || 0;
    if (count >= 30 || (!count && counts.size >= 4096)) return false;
    counts.set(key, count + 1);
    return true;
  };
}

function filmEvents(db) {
  const allow = throttle();
  return async function record(req, res) {
    const finish = (status) => res.status(status).end();
    const headers = req.headers;
    const origin = headers.origin;
    const site = origins.get(origin);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Vary', 'Origin');
    if (!site || headers.host !== 'www.renderlogic.in') return finish(403);
    res.setHeader('Access-Control-Allow-Origin', origin);
    if (req.method !== 'POST') return finish(405);
    if (!/^text\/plain(?:\s*;\s*charset=utf-8)?$/i.test(headers['content-type'] || ''))
      return finish(415);
    if (Number(headers['content-length']) > 256) return finish(413);
    let data;
    try {
      const raw = req.body;
      if (typeof raw !== 'string' && !Buffer.isBuffer(raw)) return finish(400);
      if (Buffer.byteLength(raw) > 256) return finish(413);
      data = JSON.parse(raw.toString());
    } catch {
      return finish(400);
    }
    if (
      !data || data.site !== site ||
      !(events.includes(data.event) || (site === 'portfolio' && portfolioEvents.includes(data.event))) ||
      !filmSources.includes(data.source) || Object.keys(data).length !== 3
    )
      return finish(400);
    const now = Date.now();
    if (!allow(headers, now)) return finish(429);
    const { source, event } = data;
    const date = dateIST(now);
    // One document per IST date/site/source, expiring at the start of the 91st IST day.
    const expires = Math.floor((now + offset) / day) * day - offset + 90 * day;
    const path = 'filmMetrics/' + date + '-' + site + '-' + source;
    try {
      await retry(async () => {
        const row = await db.read(path);
        row.data ??= { date, site, source, views: 0, whatsapp: 0, calls: 0, starts: 0, expires };
        row.data[event] = (row.data[event] || 0) + 1;
        await db.commit([row]);
      });
      return finish(204);
    } catch {
      return finish(503);
    }
  };
}

async function filmReport(db) {
  const now = Date.now();
  const first = dateIST(now - 6 * day);
  const last = dateIST(now);
  // The TTL index also orders the daily buckets. Limit reads even with a 90-day history.
  const rows = await db.query('filmMetrics', {
    by: 'expires', limit: origins.size * filmSources.length * 7,
  });
  const days = rows
    .filter(({ data }) => data.date >= first && data.date <= last && data.expires > now)
    .map(({ data }) => {
      const { date, site, source, views, whatsapp, calls, starts } = data;
      const day = { date, site, source, views, whatsapp, calls, starts };
      for (const key of portfolioEvents) if (data[key]) day[key] = data[key];
      return day;
    });
  return { days };
}
module.exports = { filmEvents, filmReport };
