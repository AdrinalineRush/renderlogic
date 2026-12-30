'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createService, adminKey, cronKey } = require('./fixture.cjs');
const { sendMail } = require('../api/_lib/mail.js');

const form = '/partnerships';
const admin = '/admin/partnerships';
const day = 86400000;
const inquiry = (extra = {}) => ({
  requestId: randomUUID(),
  name: 'Sample Producer',
  method: 'email',
  contact: 'producer@example.test',
  location: 'Kochi, India',
  role: 'first',
  interest: 'മലയാളം\nDiscussing a film',
  consent: true,
  website: '',
  ...extra,
});
async function login(request) {
  const { body, headers } = await request('POST', '/session', { body: { key: adminKey } });
  return { cookie: headers['set-cookie'].split(';')[0], 'x-csrf-token': body.csrfToken };
}
async function list(request, headers) {
  const result = await request('GET', admin, { headers });
  assert.equal(result.status, 200);
  assert.match(result.headers['cache-control'], /private, no-store/);
  assert.match(result.headers['x-robots-tag'], /noindex/);
  return result.body.leads;
}
const sweep = (request) =>
  request('POST', '/queue', { headers: { authorization: 'Bearer ' + cronKey } });

test('provider test inbox receives only the fixed internal reference and private dashboard URL', async t => {
  const inbox = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    inbox.push(JSON.parse(options.body));
    return Response.json({ data: [{ code: 'EM_104' }] }, { status: 201 });
  });
  const { request, mail, db } = createService({ configured: true, send: sendMail });
  const body = inquiry({ privateBudget: true, source: 'portfolio', background: 'Private studio' });
  const receipt = await request('POST', form, { body });
  assert.equal(receipt.status, 201);
  const { id } = receipt.body;
  assert.match(id, /^FP-[A-F0-9]{16}$/);
  assert.deepEqual(receipt.body, { id, emailStatus: 'sent' });
  const to = 'contact@renderlogic.in';
  assert.deepEqual(mail, [{ kind: 'partnership', id, to }]);
  assert.deepEqual(inbox[0].to, [{ email_address: { address: to } }]);
  assert.equal(inbox[0].subject, '[' + id + '] Film partnership');
  assert.ok(inbox[0].textbody.includes('https://www.renderlogic.in/admin/support/#partnerships'));
  assert.equal(inbox[0].track_clicks, false);
  assert.equal(inbox[0].track_opens, false);
  assert.doesNotMatch(JSON.stringify(inbox), /producer|example\.test|Private studio|Kochi|portfolio/i);
  assert.deepEqual(await db.query('tickets'), []);
  const [lead] = await list(request, await login(request));
  assert.equal(lead.id, id);
  assert.equal(lead.stage, 'new');
  assert.equal(lead.websiteSource, 'portfolio');
  assert.equal(lead.emailStatus, 'sent');
  assert.equal(lead.qualifiedAt, null);
  assert.equal(lead.scheduledAt, null);
  assert.equal(lead.createdAt, lead.updatedAt);
  for (const key of ['name', 'contact', 'background', 'interest', 'role', 'privateBudget', 'source'])
    assert.equal(lead[key], body[key]);
  for (const key of ['requestId', 'website', 'ip', 'hash', 'expires']) assert.ok(!(key in lead));
  await sendMail({ token: 'mock-only', region: 'in' }, {
    kind: 'partnership', id, to: body.contact, body: body.interest, subject: body.name,
  });
  assert.deepEqual(inbox[0], inbox[1]);
  await assert.rejects(sendMail({ token: 'mock-only', region: 'in' }, {
    kind: 'partnership', id: 'FP-bad\nSubject: injected',
  }));
  const service = await request('POST', '/tickets', { body: {
    requestId: randomUUID(), name: body.name, email: body.contact, category: 'film',
    subject: 'Studio services', message: 'Finishing a commercial.',
  } });
  assert.equal(service.status, 201);
  assert.equal(inbox.length, 3);
  assert.match(inbox[2].subject, /We received your brief/);
  assert.equal(inbox[2].from.name, 'RenderLogic');
  assert.doesNotMatch(inbox[2].subject + inbox[2].textbody, /ticket|support/i);
  assert.equal(inbox[2].to[0].email_address.address, body.contact);
  assert.equal((await db.query('partnerships')).length, 1);
  assert.equal((await db.query('tickets')).length, 1);
});

test('invalid consent, extra data, invalid routes, bots and cross-site forms cannot submit', async () => {
  const { request, db, mail } = createService({ configured: true });
  for (const extra of [
    { requestId: 'fake' }, { website: 'https://example.test' }, { consent: false },
    { consent: 'true' }, { name: ' ' }, { name: 'A\nB' }, { contact: 'a@b' }, { method: 'fax' },
    { method: 'call', contact: '555-0101' }, { method: 'whatsapp', contact: '+0123456789' },
    { method: 'call', contact: '+1234567890123456' }, { location: '' }, { background: 'x'.repeat(151) },
    { interest: 'x'.repeat(301) }, { role: 'other\n' }, { source: 'sensitive campaign name' },
    { time: {} }, { privateBudget: 1 }, { budget: 500 }, { stage: 'agreed' }, { emailStatus: 'sent' },
  ]) assert.equal((await request('POST', form, { body: inquiry(extra) })).status, 400);
  for (const [headers, status] of [
    [{ origin: 'https://www.achuvijayan.com' }, 403], [{ origin: undefined }, 403],
    [{ host: 'other.example.test', origin: 'https://other.example.test' }, 403],
    [{ 'content-type': 'text/plain' }, 415], [{ 'content-length': '32769' }, 413],
  ]) assert.equal((await request('POST', form, { headers, body: inquiry() })).status, status);
  assert.deepEqual(await db.query('partnerships'), []);
  assert.deepEqual(await db.query('deliveries'), []);
  assert.deepEqual(mail, []);
});

test('no receipt or notification until the lead and queue entry commit together', async t => {
  const { request, db, mail } = createService({ configured: true });
  t.mock.method(db, 'commit', async () => { throw Error('Private database detail'); });
  const result = await request('POST', form, { body: inquiry() });
  assert.equal(result.status, 503);
  assert.doesNotMatch(JSON.stringify(result.body), /Private database detail|FP-/);
  assert.deepEqual(await db.query('partnerships'), []);
  assert.deepEqual(mail, []);
});

test('concurrent submissions persist once and a changed replay cannot replace the original', async () => {
  const { request, mail, db } = createService({ configured: true });
  const body = inquiry();
  const [one, two] = await Promise.all([request('POST', form, { body }), request('POST', form, { body })]);
  assert.deepEqual([one.status, two.status].sort(), [200, 201]);
  assert.equal(one.body.id, two.body.id);
  const changed = await request('POST', form, { body: { ...body, contact: 'changed@example.test' } });
  assert.equal(changed.status, 409);
  assert.equal(mail.length, 1);
  assert.equal((await db.query('partnerships')).length, 1);
  assert.deepEqual(await db.query('deliveries'), []);
});

test('opting out of attribution after a lost response returns the original receipt', async () => {
  const { request, mail, db } = createService({ configured: true });
  const body = inquiry({ source: 'linkedin' });
  const saved = await request('POST', form, { body });
  const retry = await request('POST', form, { body: { ...body, source: 'unknown' } });
  assert.equal(retry.status, 200);
  assert.equal(retry.body.id, saved.body.id);
  assert.equal(mail.length, 1);
  assert.equal((await db.query('partnerships')).length, 1);
});

test('throttling normalizes contact details, respects IP limits and preserves retries', async t => {
  const { request } = createService();
  const body = inquiry({ method: 'whatsapp', contact: '+1 (202) 555-0100' });
  const first = await request('POST', form, { body });
  for (let i = 0; i < 4; ++i)
    assert.equal((await request('POST', form, { body: { ...body, requestId: randomUUID() } })).status, 201);
  const repeat = inquiry({ method: 'call', contact: '+12025550100' });
  assert.equal((await request('POST', form, { body: repeat })).status, 429);
  for (let i = 0; i < 7; ++i) {
    const next = inquiry({ contact: 'test' + i + '@example.test' });
    assert.equal((await request('POST', form, { body: next })).status, 201);
  }
  assert.equal((await request('POST', form, { body: inquiry() })).status, 429);
  assert.deepEqual((await request('POST', form, { body })).body, first.body);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 3600001);
  assert.equal((await request('POST', form, { body: repeat })).status, 201);
});

test('the register is private, edits need CSRF, manual entries need consent and never send mail', async () => {
  const { request, db, mail } = createService({ configured: true });
  const headers = await login(request);
  const body = inquiry({ source: 'justdial', method: 'call', contact: '+1 202 555 0101' });
  assert.equal((await request('GET', admin)).status, 401);
  const lead = admin + '/FP-0123456789ABCDEF';
  for (const [method, path] of [['POST', admin], ['PATCH', lead], ['DELETE', lead]]) {
    assert.equal((await request(method, path, { body })).status, 401);
    assert.equal((await request(method, path, { headers: { cookie: headers.cookie }, body })).status, 403);
    assert.equal((await request(method, path, {
      headers: { ...headers, origin: 'https://other.example.test' }, body,
    })).status, 403);
  }
  const denied = await request('POST', admin, { headers, body: { ...body, consent: false } });
  assert.equal(denied.status, 400);
  const result = await request('POST', admin, { headers, body });
  assert.equal(result.status, 201);
  assert.equal(result.body.emailStatus, 'manual');
  assert.deepEqual((await request('POST', admin, { headers, body })).body, result.body);
  const [saved] = await list(request, headers);
  assert.equal(saved.contact, '+12025550101');
  assert.equal(saved.source, 'justdial');
  assert.equal(saved.websiteSource, null);
  assert.equal(saved.consent, true);
  assert.deepEqual(mail, []);
  assert.deepEqual(await db.query('deliveries'), []);
});

test('first stage timestamps persist, stale edits and deletions fail, deletion cancels queued mail', async () => {
  const { request, db } = createService();
  const headers = await login(request);
  const body = inquiry();
  const receipt = await request('POST', form, { body });
  const [initial] = await list(request, headers);
  assert.equal(initial.source, 'unknown');
  const path = admin + '/' + initial.id;
  const patch = (lead, fields) => request('PATCH', path, { headers, body: { updatedAt: lead.updatedAt, ...fields } });
  const remove = lead => request('DELETE', path + '?updatedAt=' + encodeURIComponent(lead.updatedAt), { headers });
  for (const fields of [{ stage: 'bad' }, { source: 'bad' }, {}, { contact: 'replacement@example.test' }])
    assert.equal((await patch(initial, fields)).status, 400);
  const edits = await Promise.all([patch(initial, { source: 'maps' }), patch(initial, { source: 'event' })]);
  assert.deepEqual(edits.map(r => r.status).sort(), [200, 409]);
  let lead = edits.find(r => r.status === 200).body.lead;
  assert.equal((await remove(initial)).status, 409);
  assert.equal(edits.find(r => r.status === 200).body.lead.websiteSource, 'unknown');
  assert.equal((await request('DELETE', path, { headers })).status, 400);
  let qualifiedAt, scheduledAt;
  for (const stage of ['qualified', 'scheduled', 'proposal', 'agreed', 'closed', 'qualified', 'scheduled']) {
    const change = await patch(lead, { stage });
    assert.equal(change.status, 200);
    assert.ok(change.body.lead.updatedAt > lead.updatedAt);
    lead = change.body.lead;
    if (stage === 'qualified') qualifiedAt ??= lead.updatedAt;
    if (stage === 'scheduled') scheduledAt ??= lead.updatedAt;
    assert.equal(lead.qualifiedAt, qualifiedAt);
    assert.equal(lead.scheduledAt, scheduledAt || null);
  }
  assert.deepEqual((await request('POST', form, { body })).body, receipt.body);
  assert.deepEqual((await list(request, headers)), [lead]);
  assert.deepEqual((await remove(lead)).body, { deleted: true });
  assert.equal((await remove(lead)).status, 404);
  assert.deepEqual(await db.query('partnerships'), []);
  assert.deepEqual(await db.query('deliveries'), []);
});

test('expiry hides stale records immediately and cron removes them without sending notices', async t => {
  const { request, db, mail } = createService();
  await request('POST', form, { body: inquiry() });
  await request('POST', form, { body: inquiry() });
  const [active, stale] = await list(request, await login(request));
  let now = Date.parse(stale.createdAt) + 89 * day;
  t.mock.method(Date, 'now', () => now);
  const update = (lead, headers) => request('PATCH', admin + '/' + lead.id, {
    headers, body: { stage: 'qualified', updatedAt: lead.updatedAt },
  });
  const refreshed = await update(active, await login(request));
  assert.equal(refreshed.status, 200);
  now += day;
  const headers = await login(request);
  assert.deepEqual(await list(request, headers), [refreshed.body.lead]);
  assert.equal((await update(stale, headers)).status, 404);
  assert.equal((await request('POST', '/queue', { headers })).status, 401);
  assert.equal((await db.query('partnerships')).length, 2);
  await db.commit([{ path: 'config/mail', version: null, data: { region: 'in', token: 'mock-only' } }]);
  assert.equal((await sweep(request)).status, 200);
  assert.deepEqual(mail.map(m => m.id), [active.id]);
  assert.equal((await db.query('partnerships')).length, 1);
  assert.deepEqual(await db.query('deliveries'), []);
  now += 89 * day;
  assert.equal((await sweep(request)).status, 200);
  assert.deepEqual(await db.query('partnerships'), []);
});

test('temporary failures retry once per claim, uncertain delivery remains recorded without replay', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let calls = 0;
  const { request, mail } = createService({
    configured: true,
    send() {
      ++calls;
      throw Object.assign(Error('Private provider detail'), { retryable: calls === 1, uncertain: calls > 1 });
    },
  });
  const body = inquiry();
  const first = await request('POST', form, { body });
  assert.equal(first.status, 201);
  assert.equal(first.body.emailStatus, 'queued');
  now += 180000;
  const results = await Promise.all([sweep(request), sweep(request)]);
  assert.deepEqual(results.map(r => r.status), [200, 200]);
  now += 180000;
  await sweep(request);
  assert.equal(mail.length, 2);
  const [lead] = await list(request, await login(request));
  assert.equal(lead.emailStatus, 'uncertain');
  assert.equal(lead.createdAt, lead.updatedAt);
  assert.doesNotMatch(JSON.stringify(lead), /Private provider detail/);
});

test('deleting a lead while a notice is in flight cannot bring the record back', async () => {
  const { request, db } = createService({
    configured: true,
    async send() {
      const headers = await login(request);
      const [lead] = await list(request, headers);
      const path = admin + '/' + lead.id + '?updatedAt=' + encodeURIComponent(lead.updatedAt);
      const result = await request('DELETE', path, { headers });
      return result.status === 200;
    },
  });
  const result = await request('POST', form, { body: inquiry() });
  assert.equal(result.body.emailStatus, 'sent');
  assert.deepEqual(await db.query('partnerships'), []);
  assert.deepEqual(await db.query('deliveries'), []);
});

test('a permanent mail failure preserves the enquiry and cannot reveal provider errors', async () => {
  const { request, db, mail } = createService({
    configured: true,
    send() { throw Error('Private provider diagnostic'); },
  });
  const body = inquiry();
  const receipt = await request('POST', form, { body });
  assert.equal(receipt.status, 201);
  assert.equal(receipt.body.emailStatus, 'failed');
  assert.doesNotMatch(JSON.stringify(receipt), /Private provider diagnostic/);
  const [lead] = await list(request, await login(request));
  assert.equal(lead.contact, body.contact);
  assert.equal(lead.emailStatus, 'failed');
  assert.deepEqual(await db.query('deliveries'), []);
  assert.equal(mail.length, 1);
});

test('a synthetic production check is labeled, routed only to the studio and duplicate-safe', async t => {
  const inbox = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    inbox.push(JSON.parse(options.body));
    return Response.json({ data: [{ code: 'EM_104' }] }, { status: 201 });
  });
  const { request } = createService({ configured: true, send: sendMail });
  const body = inquiry({ contact: 'partnership-check@renderlogic.invalid' });
  const first = await request('POST', form, { body });
  assert.equal(first.status, 201);
  const second = await request('POST', form, { body });
  assert.equal(second.status, 200);
  assert.equal(second.body.id, first.body.id);
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].subject, '[INTERNAL TEST] [' + first.body.id + '] Film partnership');
  assert.match(inbox[0].textbody, /Synthetic system check only/);
  assert.deepEqual(inbox[0].to, [{ email_address: { address: 'contact@renderlogic.in' } }]);
  assert.doesNotMatch(JSON.stringify(inbox), /renderlogic\.invalid|Sample Producer|Kochi/);
  assert.equal((await request('POST', form, { body: inquiry({ synthetic: true }) })).status, 400);
});
