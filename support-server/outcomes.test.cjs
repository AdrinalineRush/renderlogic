'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createService, adminKey, cronKey } = require('./fixture.cjs');
const { attribution } = require('../api/_lib/outcomes.js');

const ticket = (extra = {}) => ({
  requestId: randomUUID(), name: 'Synthetic Studio', email: 'fiction@example.test', category: 'film',
  subject: 'Studio enquiry', message: 'Private message in a synthetic fixture.', ...extra,
});
const partnership = (extra = {}) => ({
  requestId: randomUUID(), name: 'Synthetic Partner', method: 'email', contact: 'private@example.test',
  role: 'finance', location: 'Private location', interest: 'Private funding details', consent: true, ...extra,
});
const step = (extra = {}) => ({
  owner: 'dots', due: '2026-01-01', action: 'verify', stage: 'qualified',
  alias: 'S-D01-01', source: 'referral', ...extra,
});
async function login(request) {
  const { body, headers } = await request('POST', '/session', { body: { key: adminKey } });
  return { cookie: headers['set-cookie'].split(';')[0], 'x-csrf-token': body.csrfToken };
}
async function view(request, headers) {
  const result = await request('GET', '/admin/outcomes', { headers });
  assert.equal(result.status, 200);
  assert.equal(result.headers['cache-control'], 'private, no-store');
  assert.doesNotMatch(JSON.stringify(result.body), /Synthetic|fiction|@|Private|requestId|hash|contact|adminHash/i);
  return result.body.rows;
}
const sweep = request => request('POST', '/queue', { headers: { authorization: 'Bearer ' + cronKey } });
const health = (request, headers) => request('GET', '/admin/queue-health', { headers });

test('commercial sources and campaigns are exact allowlists, never public or part of the retry identity', async () => {
  const { request, mail } = createService({ configured: true });
  const headers = await login(request);
  const body = ticket({ source: 'google', campaign: 'brand_films', stage: 'paid', alias: 'S-D99-55' });
  const created = await request('POST', '/tickets', { body });
  assert.deepEqual(Object.keys(created.body).sort(), ['emailStatus', 'id']);
  assert.deepEqual((await request('POST', '/tickets', { body: { ...body, source: 'unknown', campaign: '' } })).body, created.body);
  assert.equal(mail.length, 1);
  assert.doesNotMatch(JSON.stringify(mail), /google|brand_films|private message|S-D99/i);
  const [row] = await view(request, headers);
  assert.equal(row.source, 'google');
  assert.equal(row.campaign, 'brand_films');
  assert.equal(row.stage, 'new');
  assert.equal(row.alias, '');
  for (const source of ['brand-films', 'editing', 'finishing', 'achu-commercials', 'achu-portfolio'])
    assert.equal(attribution({ category: 'vfx' }, { source }).source, source);
  for (const source of ['https://private.example', {}, 'brand-films?user', ['portfolio'], '__proto__', null, undefined]) {
    const result = attribution({ category: 'film' }, { source, campaign: source });
    assert.equal(result.source, 'unknown');
    assert.equal(result.campaign, 'unknown');
  }
  for (const category of ['support','demo','development','general'])
    assert.deepEqual(attribution({ category }, body), {});
});

test('access controls, ticket status isolation, owner confirmation and stale updates', async () => {
  const { request, mail } = createService({ configured: true });
  for (const path of ['/admin/outcomes','/admin/queue-health'])
    assert.equal((await request('GET', path)).status, 401);
  const headers = await login(request);
  const { body: { id } } = await request('POST', '/tickets', { body: ticket({ category: 'vfx' }) });
  const path = '/admin/tickets/' + id;
  const [row] = await view(request, headers);
  const patch = (item, outcome, extra = {}, auth = headers) => request('PATCH', path, {
    headers: auth, body: { updatedAt: item.updatedAt, outcome, ...extra },
  });
  assert.equal((await patch(row, step(), {}, { cookie: headers.cookie })).status, 403);
  for (const bad of [null, {}, [], step({ stage: 'funded' }), step({ stage: 'signed' }), step({ stage: 'paid' }),
    step({ owner: 'anyone' }), step({ owner: '' }), step({ due: '2026-02-29' }), step({ action: '' }),
    step({ source: 'unknown-value' }), step({ alias: 'Private name' }), step({ signedAt: Date.now() })])
    assert.equal((await patch(row, bad)).status, 400);
  for (const extra of [{ reply: 'send me' }, { note: 'test' }, { status: 'closed' }, { priority: 'urgent' }])
    assert.equal((await patch(row, step(), extra)).status, 400);
  const qualified = (await patch(row, step())).body.ticket;
  assert.equal((await patch(row, step())).status, 409);
  let current = qualified;
  for (const stage of ['brief','proposal','signed','paid','closed']) {
    current = (await patch(current, step({ stage, confirmed: true }))).body.ticket;
    assert.equal(current.stage, stage);
    assert.equal(current[stage + 'At'], current.updatedAt);
    assert.equal(current.status, 'open');
  }
  const [result] = await view(request, headers);
  assert.equal(result.milestones.qualified, qualified.updatedAt);
  assert.equal(result.milestones.held, undefined);
  assert.equal(result.milestones.paid, current.paidAt);
  assert.equal(result.source, 'referral');
  assert.equal(result.websiteSource, 'unknown');
  assert.equal(result.alias, 'S-D01-01');
  assert.equal(mail.length, 1);
  const demo = await request('POST', '/tickets', { body: ticket({ category: 'demo', product: 'RL ShotOps' }) });
  const demoPath = '/admin/tickets/' + demo.body.id;
  const { body: { ticket: { updatedAt } } } = await request('GET', demoPath, { headers });
  assert.equal((await request('PATCH', demoPath, { headers, body: { updatedAt, outcome: step() } })).status, 400);
  assert.equal((await view(request, headers)).length, 1);
});

test('partnership reporting excludes synthetic entries, distinguishes milestones and preserves expiry', async () => {
  const { request, db } = createService();
  const headers = await login(request);
  await request('POST', '/partnerships', { body: partnership({ contact: 'partnership-check@renderlogic.invalid' }) });
  await request('POST', '/partnerships', { body: partnership({ source: 'referral' }) });
  const rows = await view(request, headers);
  assert.equal(rows.length, 1);
  const path = 'partnerships/' + rows[0].id;
  const expiry = async () => (await db.read(path)).data.expires;
  const original = await expiry();
  const patch = (lead, values) => request('PATCH', '/admin/' + path, {
    headers, body: { updatedAt: lead.updatedAt, outcome: step({ alias: 'P-001', owner: 'duet', ...values }) },
  });
  let lead = (await patch(rows[0], { stage: 'new' })).body.lead;
  assert.equal(await expiry(), original);
  assert.equal((await patch(lead, { stage: 'paid', confirmed: true })).status, 400);
  assert.equal((await patch(lead, { stage: 'funded' })).status, 400);
  for (const stage of ['qualified','scheduled','held','reviewed','agreed','signed','funded']) {
    lead = (await patch(lead, { stage, confirmed: true })).body.lead;
    assert.equal(lead[stage + 'At'], lead.updatedAt);
    if (stage === 'agreed') assert.equal(lead.signedAt, undefined);
    if (stage === 'signed') assert.equal(lead.fundedAt, undefined);
  }
  const [result] = await view(request, headers);
  assert.equal(result.alias, 'P-001');
  assert.equal(result.milestones.funded, lead.fundedAt);
  assert.equal(result.milestones.proposal, undefined);
  const removed = await request('DELETE', '/admin/' + path + '?updatedAt=' + encodeURIComponent(lead.updatedAt), { headers });
  assert.equal(removed.status, 200);
  assert.deepEqual(await view(request, headers), []);
});

test('due diligence is its own partnership stage and expiry is announced without changing it', async t => {
  let now = Date.parse('2026-12-30T06:00:00Z');
  const day = 86400000;
  t.mock.method(Date, 'now', () => now);
  const { request, db } = createService();
  const headers = await login(request);
  await request('POST', '/partnerships', { body: partnership({ source: 'referral' }) });
  await request('POST', '/tickets', { body: ticket() });
  const lead = async () => (await view(request, headers)).find(row => row.category === 'partnership');
  const outcome = async values => request('PATCH', '/admin/partnerships/' + (await lead()).id, {
    headers, body: { updatedAt: (await lead()).updatedAt, outcome: step({ alias: 'P-001', owner: 'duet', due: '2027-06-01', ...values }) },
  });
  assert.equal((await lead()).expiresOn, '2027-03-30');
  assert.deepEqual((await lead()).flags, ['unplanned']);
  assert.equal((await outcome({ stage: 'diligence' })).status, 200);
  const current = await lead();
  assert.equal(current.stage, 'diligence');
  assert.equal(current.milestones.diligence, current.updatedAt);
  assert.equal(current.milestones.signed, undefined);
  assert.equal(current.milestones.funded, undefined);
  // A finishing or production brief has no diligence stage and no automatic expiry.
  const brief = (await view(request, headers)).find(row => row.category === 'film');
  assert.equal(brief.expiresOn, undefined);
  assert.equal((await request('PATCH', '/admin/tickets/' + brief.id, {
    headers, body: { updatedAt: brief.updatedAt, outcome: step({ stage: 'diligence' }) } })).status, 400);
  const { data: { expires } } = await db.read('partnerships/' + current.id);
  assert.equal(expires, Date.parse(current.updatedAt) + 90 * day);
  now += 77 * day;
  Object.assign(headers, await login(request));
  assert.deepEqual((await lead()).flags, ['expiring']);
  assert.equal((await db.read('partnerships/' + current.id)).data.expires, expires, 'viewing never extends a record');
  // The daily scan's causes are unchanged. Only the open brief above is reported.
  await sweep(request);
  const { body: { review } } = await health(request, headers);
  assert.deepEqual([review.overdue, review.duplicates], [0, 0]);
  assert.equal(Object.hasOwn(review, 'expiring'), false);
  now = expires;
  Object.assign(headers, await login(request)); // Sessions last eight hours.
  assert.equal(await lead(), undefined);
});

test('manual services require consent, separate WhatsApp and phone from clicks, flag overlaps and overdue work', async () => {
  const { request, mail } = createService({ configured: true });
  const headers = await login(request);
  const body = partnership({ category: 'film', method: 'whatsapp', contact: '+15550100225' });
  assert.equal((await request('POST', '/partnerships', { body })).status, 400);
  assert.equal((await request('POST', '/admin/partnerships', { headers, body: { ...body, consent: false } })).status, 400);
  for (const method of ['whatsapp', 'call']) {
    const created = await request('POST', '/admin/partnerships', { headers, body: { ...body, method, requestId: randomUUID() } });
    assert.equal(created.status, 201);
  }
  for (const row of await view(request, headers)) {
    assert.equal(row.category, 'film');
    const updated = await request('PATCH', '/admin/partnerships/' + row.id, {
      headers, body: { updatedAt: row.updatedAt, outcome: step({ stage: 'brief', alias: 'I-D03-02' }) },
    });
    assert.equal(updated.status, 200);
  }
  const rows = await view(request, headers);
  assert.equal(rows.length, 2);
  for (const row of rows) assert.deepEqual(row.flags.sort(), ['duplicate', 'overdue']);
  assert.deepEqual(mail, []);
});

test('queue alerts once on an uncertain delivery, never returns payload or resends, and exposes an expiring heartbeat', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { request, mail } = createService({
    configured: true, send() { throw Object.assign(Error('Secret provider response'), { uncertain: true }); },
  });
  const headers = await login(request);
  assert.equal((await health(request, headers)).body.stale, true);
  await request('POST', '/tickets', { body: ticket() });
  const alerted = await sweep(request);
  assert.equal(alerted.status, 200);
  assert.deepEqual(alerted.body, { ok: false, attention: true });
  assert.deepEqual((await sweep(request)).body, { ok: true, attention: false });
  const status = (await health(request, headers)).body;
  assert.equal(status.lastIssue, now);
  assert.equal(status.stale, false);
  assert.doesNotMatch(JSON.stringify(status), /secret|provider|@|RL-|token|contact|mail|key/i);
  now += 91 * 60000;
  assert.equal((await health(request, headers)).body.stale, true);
  assert.equal(mail.length, 1);
});

test('a reply that fails after a good confirmation is counted until a later reply gets through', async () => {
  let fate = 'sent';
  const { request } = createService({ configured: true, send: async () => {
    if (fate === 'sent') return true;
    throw Object.assign(Error('Secret provider response'), { uncertain: fate === 'uncertain', retryable: fate === 'queued' });
  } });
  const headers = await login(request);
  const { body: { id, emailStatus } } = await request('POST', '/tickets', { body: ticket() });
  assert.equal(emailStatus, 'sent');
  const counted = async () => (await view(request, headers))[0].flags.includes('delivery');
  const listed = async () => (await request('GET', '/admin/tickets', { headers })).body.tickets[0];
  async function reply(result) {
    fate = result;
    const { updatedAt } = await listed();
    const { status, body } = await request('PATCH', '/admin/tickets/' + id, { headers, body: { reply: 'Private reply text', updatedAt } });
    assert.equal(status, 200);
    assert.equal(body.events.at(-1).emailStatus, result);
    assert.equal(body.ticket.emailStatus, 'sent', 'the confirmation itself did arrive');
    return body;
  }
  assert.equal(await counted(), false);
  for (const failure of ['failed', 'uncertain']) {
    const { ticket: open, events } = await reply(failure);
    assert.equal(await counted(), true, failure);
    assert.equal((await listed()).replyIssueAt, events.at(-1).createdAt, 'only a time is kept');
    // The mark never makes an open ticket look changed, and other work on it keeps the mark.
    const saved = await request('PATCH', '/admin/tickets/' + id, { headers, body: { priority: failure === 'failed' ? 'high' : 'low', updatedAt: open.updatedAt } });
    assert.equal(saved.status, 200);
    assert.equal(await counted(), true);
    await reply('sent');
    assert.equal(await counted(), false, 'a later reply that goes through clears it');
    assert.equal('replyIssueAt' in await listed(), false);
  }
  await reply('queued');
  assert.equal(await counted(), false, 'waiting is not a failure');
});

test('a delivery overdue behind 120 other jobs is found using ascending due order', async () => {
  const { request, db } = createService();
  const headers = await login(request);
  const now = Date.now();
  await db.commit(Array.from({ length: 121 }, (_, i) => ({
    path: 'deliveries/' + i, data: { due: i === 120 ? now - 2 * 3600000 : now + i }, version: null,
  })));
  const status = (await health(request, headers)).body;
  assert.equal(status.oldest, now - 2 * 3600000);
  assert.equal(status.partial, true);
  assert.equal(status.stalled, true);
  for (let i = 0; i < 2; i++) assert.deepEqual((await sweep(request)).body, { ok: false, attention: true });
});

test('daily exception scan runs once per IST day, even on racing sweeps. Only admin gets aggregate causes', async t => {
  const { request, db, mail } = createService({ configured: true });
  let now = Date.parse('2026-12-30T18:29:00Z');
  t.mock.method(Date, 'now', () => now);
  const headers = await login(request);
  const counters = [];
  const query = db.query;
  db.query = (name, options) => {
    if (['tickets','partnerships'].includes(name) && options?.until === undefined) counters.push([name, options.limit]);
    return query(name, options);
  };
  const old = new Date(now - 26 * 3600000).toISOString();
  await db.commit([0, 1, 2, 3, 4].map(i => ({
    path: 'tickets/' + i, version: null,
    data: { id: 'RL-EXAMPLE-' + i, createdAt: old, updatedAt: old, category: 'film',
      status: i === 3 ? 'resolved' : 'open', name: 'Never send private contact',
      ...(i < 2 && { followUp: { alias: 'S-D02-01', owner: 'dots', action: 'respond', due: '2026-12-29' } }),
      ...(i === 4 && { lastReplyAt: old }),
    },
  })));
  const checks = await Promise.all([sweep(request), sweep(request)]);
  assert.deepEqual(checks.map(r => r.status), [200, 200]);
  assert.deepEqual(checks.map(r => r.body.ok).sort(), [false,true]);
  assert.deepEqual(counters, [['tickets',251],['partnerships',251]]);
  assert.deepEqual((await sweep(request)).body, { ok: true, attention: false });
  assert.equal(counters.length, 2);
  const first = await health(request, headers);
  assert.deepEqual(first.body.review, {
    date: '2026-12-30', result: 'complete', overdue: 2, unreviewed: 1, duplicates: 1, attention: true,
  });
  assert.doesNotMatch(JSON.stringify(first.body), /RL-|S-D|private|dots|contact/);
  now += 60000;
  assert.deepEqual((await sweep(request)).body, { ok: false, attention: true });
  assert.equal(counters.length, 4);
  assert.equal((await health(request, headers)).body.review.date, '2026-12-31');
  assert.deepEqual(mail, []);
});

test('daily review surfaces a failed read without retrying the scan or interrupting mail', async () => {
  const { request, db, mail } = createService({ configured: true });
  const headers = await login(request);
  const query = db.query;
  db.query = (name, options) => {
    if (name === 'tickets') throw Error('sensitive details');
    return query(name, options);
  };
  await request('POST', '/tickets', { body: ticket() });
  assert.deepEqual((await sweep(request)).body, { ok: false, attention: true });
  assert.equal((await health(request, headers)).body.review.result, 'unavailable');
  assert.deepEqual((await sweep(request)).body, { ok: true, attention: false });
  assert.equal(mail.length, 1);
});
