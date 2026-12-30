'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createService, adminKey, cronKey } = require('./fixture.cjs');
const { filmEvents } = require('../api/_lib/film-metrics');

const studio = 'https://www.renderlogic.in';
const portfolio = 'https://www.achuvijayan.com';
const page = { site: 'studio', source: 'google', event: 'views' };
const report = '/admin/film-metrics';
const day = 86400000;
const midnight = Date.parse('2026-12-30T00:00:00+05:30');

async function login(request) {
  const result = await request('POST', '/session', { body: { key: adminKey } });
  return { cookie: result.headers['set-cookie'].split(';')[0] };
}

function setup() {
  const service = createService();
  const record = filmEvents(service.db);
  const send = async ({ data = page, body = JSON.stringify(data), headers, method = 'POST' } = {}) => {
    const req = {
      method,
      headers: {
        host: 'www.renderlogic.in', origin: studio, 'content-type': 'text/plain;charset=UTF-8',
        'x-vercel-forwarded-for': '192.0.2.44', ...headers,
      },
      body,
    };
    const result = { headers: {} };
    return record(req, {
      setHeader(key, value) { result.headers[key.toLowerCase()] = value; },
      status(code) { result.code = code; return this; },
      end() { return result; },
    });
  };
  return { ...service, send };
}

test('only exact approved origins and matching site values can increment a group', async () => {
  const { db, send } = setup();
  for (const headers of [
    { origin: undefined }, { origin: 'null' }, { origin: 'https://achuvijayan.com' },
    { origin: 'http://www.renderlogic.in' }, { origin: studio + '.example.test' },
    { host: 'untrusted.example.test' },
  ]) {
    const result = await send({ headers });
    assert.equal(result.code, 403);
    assert.equal(result.headers['access-control-allow-origin'], undefined);
  }
  assert.equal((await send({ headers: { origin: portfolio } })).code, 400);
  assert.equal((await send({ data: { ...page, site: 'portfolio' } })).code, 400);
  assert.deepEqual(await db.query('filmMetrics'), []);
  for (const [origin, site] of [[portfolio, 'portfolio'], [studio, 'studio']]) {
    const result = await send({ headers: { origin }, data: { ...page, site } });
    assert.equal(result.code, 204);
    assert.equal(result.headers['access-control-allow-origin'], origin);
    assert.equal(result.headers.vary, 'Origin');
    assert.equal(result.headers['access-control-allow-credentials'], undefined);
    assert.equal(result.headers['set-cookie'], undefined);
  }
  assert.equal((await db.query('filmMetrics')).length, 2);
});

test('arbitrary source details, unknown events, extra fields and oversized bodies are rejected', async () => {
  const { db, send } = setup();
  for (const data of [
    { ...page, source: 'example.test/secret' }, { ...page, source: ['google'] },
    { ...page, event: 'confirmed' }, { ...page, name: 'Visitor' }, { ...page, id: 'FP-0123456789ABCDEF' },
    { ...page, event: '__proto__' }, { ...page, site: 'invalid' }, {}, null,
  ]) assert.equal((await send({ data })).code, 400);
  assert.equal((await send({ method: 'GET' })).code, 405);
  assert.equal((await send({ headers: { 'content-type': 'application/json' } })).code, 415);
  assert.equal((await send({ headers: { 'content-length': '257' } })).code, 413);
  assert.equal((await send({ body: 'ള'.repeat(86) })).code, 413);
  assert.equal((await send({ body: '{"invalid' })).code, 400);
  assert.deepEqual(await db.query('filmMetrics'), []);
  assert.equal((await send({ body: Buffer.from(JSON.stringify(page).padEnd(256)) })).code, 204);
});

test('concurrent counts retain no address, agent, identifier, referrer or event history', async t => {
  t.mock.method(Date, 'now', () => midnight + 300);
  const { send, db, request } = setup();
  const headers = { 'user-agent': 'unique agent', referer: 'https://example.test/private', cookie: 'id=abc' };
  const results = await Promise.all(['views', 'calls', 'whatsapp', 'starts', 'views'].map(
    event => send({ headers, data: { ...page, event } }),
  ));
  assert.ok(results.every(r => r.code === 204));
  const [row, extra] = await db.query('filmMetrics');
  assert.equal(extra, undefined);
  assert.equal(row.path, 'filmMetrics/2026-12-30-studio-google');
  const counts = { date: '2026-12-30', site: 'studio', source: 'google', views: 2, calls: 1, whatsapp: 1, starts: 1 };
  assert.deepEqual(row.data, { ...counts, expires: midnight + 90 * day });
  for (const collection of ['limits', 'partnerships', 'deliveries', 'tickets'])
    assert.deepEqual(await db.query(collection), []);
  assert.equal((await request('GET', report)).status, 401);
  const admin = await login(request);
  const result = await request('GET', report, { headers: admin });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { days: [counts] });
  assert.match(result.headers['cache-control'], /private, no-store/);
});

test('guide and homepage contacts belong to the portfolio and never mix with partnership page counts', async t => {
  t.mock.method(Date, 'now', () => midnight + 300);
  const { send, db, request } = setup();
  const own = { headers: { origin: portfolio } };
  const data = event => ({ site: 'portfolio', source: 'google', event });
  for (const event of ['guideViews', 'guideCalls', 'homeWhatsapp', 'homeEmails'])
    assert.equal((await send({ data: { ...page, event } })).code, 400, 'studio cannot send ' + event);
  assert.deepEqual(await db.query('filmMetrics'), []);
  for (const event of ['guideViews', 'guideViews', 'homeWhatsapp', 'views'])
    assert.equal((await send({ ...own, data: data(event) })).code, 204);
  const { body } = await request('GET', report, { headers: await login(request) });
  assert.deepEqual(body.days, [{ date: '2026-12-30', site: 'portfolio', source: 'google',
    views: 1, whatsapp: 0, calls: 0, starts: 0, guideViews: 2, homeWhatsapp: 1 }]);
  // A group first written by the earlier release has none of the newer counters.
  const path = 'filmMetrics/2026-12-30-portfolio-bing';
  await db.commit([{ path, version: null, data: { date: '2026-12-30', site: 'portfolio', source: 'bing',
    views: 3, whatsapp: 0, calls: 0, starts: 0, expires: midnight + 90 * day } }]);
  assert.equal((await send({ ...own, data: { ...data('homeEmails'), source: 'bing' } })).code, 204);
  const { data: row } = await db.read(path);
  assert.equal(row.homeEmails, 1);
  assert.equal(row.views, 3);
  assert.equal(row.expires, midnight + 90 * day);
});

test('the report covers the last seven India dates and the existing cron expires older groups', async t => {
  let now = midnight - 7 * day;
  t.mock.method(Date, 'now', () => now);
  const { send, request, db } = setup();
  await send();
  now += day;
  await send();
  now = midnight - 1;
  await send();
  now++;
  await send();
  await send({ data: { ...page, source: 'unknown' } });
  const result = await request('GET', report, { headers: await login(request) });
  assert.deepEqual(result.body.days.map(row => row.date), ['2026-12-30', '2026-12-30', '2026-12-29', '2026-12-24']);
  assert.ok(result.body.days.some(row => row.source === 'unknown'));
  const sweep = () => request('POST', '/queue', { headers: { authorization: 'Bearer ' + cronKey } });
  now = midnight + 90 * day - 1;
  assert.equal((await sweep()).status, 200);
  assert.equal((await db.query('filmMetrics')).length, 2);
  now++;
  assert.equal((await sweep()).status, 200);
  assert.deepEqual(await db.query('filmMetrics'), []);
});

test('a warm instance limits bursts across sources without storing rate identifiers', async t => {
  let now = midnight;
  t.mock.method(Date, 'now', () => now);
  const { send, db } = setup();
  for (let i = 0; i < 30; ++i) assert.equal((await send()).code, 204);
  assert.equal((await send({ data: { ...page, source: 'maps' } })).code, 429);
  assert.equal((await send({ headers: { 'x-vercel-forwarded-for': '192.0.2.20' } })).code, 204);
  now += 60000;
  assert.equal((await send()).code, 204);
  assert.equal((await db.query('filmMetrics'))[0].data.views, 32);
  assert.deepEqual(await db.query('limits'), []);
});

test('storage failure returns no false acknowledgement or diagnostic information', async t => {
  const { send, db } = setup();
  t.mock.method(db, 'commit', async () => { throw Error('Private diagnostic'); });
  const result = await send();
  assert.equal(result.code, 503);
  assert.doesNotMatch(JSON.stringify(result), /Private diagnostic/);
  assert.deepEqual(await db.query('filmMetrics'), []);
});
