'use strict';
const crypto = require('node:crypto');
const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');
const random = () => crypto.randomBytes(32).toString('base64url');
const equal = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  crypto.timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)));
const fail = (status, message) => {
  throw Object.assign(Error(message), { status });
};
function field(value, min, max, multiline = false) {
  if (
    typeof value !== 'string' ||
    value.trim().length < min ||
    value.length > max ||
    /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(value) ||
    (!multiline && /[\t\r\n]/.test(value))
  )
    fail(400, 'Please check the request fields.');
  return value.trim();
}
async function retry(fn) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (!e.conflict) throw e;
      if (i >= 4) fail(409, 'This request changed. Refresh and try again.');
      await new Promise((r) => setTimeout(r, 15 * (i + 1) + Math.random() * 50));
    }
  }
}
const create = (path, data) => ({ path, version: null, data });
async function counter(db, key, max, period = 3600000) {
  const row = await db.read('limits/' + digest(key));
  const now = Date.now();
  if (!row.data || row.data.expires <= now) row.data = { expires: now + period, count: 0 };
  if (++row.data.count > max) fail(429, 'Too many requests. Please try again later.');
  return row;
}
module.exports = { digest, random, equal, fail, field, retry, create, counter };
