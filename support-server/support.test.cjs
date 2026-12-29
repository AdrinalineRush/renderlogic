'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createService, adminKey, cronKey } = require('./fixture.cjs');

// Every test gets isolated storage and an in-memory mail transport.
function inquiry(fields = {}) {
  return {
    name: 'Demo Artist',
    email: 'demo.artist@example.test',
    category: 'support',
    product: 'RL ShotOps',
    subject: 'Exporting a production report',
    message: 'How can I export only the shots from the selected reel?',
    website: '',
    requestId: randomUUID(),
    ...fields,
  };
}

async function submit(request, body = inquiry()) {
  const result = await request('POST', '/tickets', { body });
  assert.equal(result.status, 201);
  assert.match(result.body.id, /^RL-[A-Za-z0-9-]+$/);
  return result.body;
}

async function login(request) {
  const session = await request('POST', '/session', { body: { key: adminKey } });
  assert.equal(session.status, 200);
  assert.equal(session.body.authenticated, true);
  assert.ok(session.body.csrfToken);
  const cookie = session.headers['set-cookie'].split(';')[0];
  return { cookie, 'x-csrf-token': session.body.csrfToken };
}

async function get(request, headers, path = '/admin/tickets') {
  const result = await request('GET', path, { headers });
  assert.equal(result.status, 200);
  return result.body;
}

function sweep(request) {
  return request('POST', '/queue', { headers: { authorization: 'Bearer ' + cronKey } });
}

test('a public submission returns only a receipt, persists the brief and sends a confirmation', async () => {
  const { request, mail } = createService({ configured: true });
  const body = inquiry({ message: 'First reel\nSecond reel — 24 fps' });
  const receipt = await submit(request, body);
  assert.equal(receipt.emailStatus, 'sent');
  assert.deepEqual(Object.keys(receipt).sort(), ['emailStatus', 'id']);
  assert.equal(mail.length, 1);
  assert.equal(mail[0].kind, 'confirmation');
  assert.equal(mail[0].to, body.email);
  assert.equal(mail[0].id, receipt.id);

  const { ticket } = await get(request, await login(request), '/admin/tickets/' + receipt.id);
  for (const field of ['subject', 'message', 'category', 'product', 'name', 'email']) {
    assert.equal(ticket[field], body[field], field);
  }
  assert.equal(ticket.status, 'open');
  assert.equal(ticket.priority, 'normal');
  assert.equal(ticket.emailStatus, 'sent');
  assert.ok(Number.isFinite(Date.parse(ticket.createdAt)));
  assert.ok(Number.isFinite(Date.parse(ticket.updatedAt)));
});

test('project inquiries do not require a product, and demo requests accept a supported product', async () => {
  const { request, mail } = createService({ configured: true });
  const film = await submit(request, inquiry({ category: 'film', product: '' }));
  const demo = await submit(request, inquiry({ category: 'demo', product: 'RL Guides' }));
  assert.notEqual(demo.id, film.id);
  assert.equal(mail.length, 2);
});

test('general inquiries accept an optional known product and retain it in the admin view', async () => {
  const { request } = createService();
  const headers = await login(request);
  for (const product of ['', 'RL Studio AI']) {
    const receipt = await submit(request, inquiry({ category: 'general', product }));
    const { ticket } = await get(request, headers, '/admin/tickets/' + receipt.id);
    assert.equal(ticket.product, product);
    assert.equal(ticket.category, 'general');
  }
});

test('server validation rejects malformed fields without saving a ticket or sending mail', async t => {
  for (const [label, changes] of [
    ['missing request ID', { requestId: '' }],
    ['invalid request ID', { requestId: 'invalid' }],
    ['blank name', { name: '  ' }],
    ['long name', { name: 'x'.repeat(101) }],
    ['invalid address', { email: 'artist@' }],
    ['second recipient', { email: 'one@example.test, two@example.test' }],
    ['newline in subject', { subject: 'Problem\nwith tabs' }],
    ['unexpected product for film', { category: 'film', product: 'RL ShotOps' }],
    ['line break in address', { email: 'one@example.test\r\nCc: two@example.test' }],
    ['bad category', { category: 'unknown' }],
    ['missing support product', { product: '' }],
    ['missing demo product', { category: 'demo', product: '' }],
    ['invalid optional product', { category: 'general', product: 'Unknown SKU' }],
    ['non-string optional product', { category: 'general', product: null }],
    ['unexpected product for VFX', { category: 'vfx', product: 'RL Guides' }],
    ['unlisted product', { product: 'Nonexistent Product' }],
    ['short subject', { subject: 'ab' }],
    ['long subject', { subject: 'x'.repeat(151) }],
    ['short message', { message: 'x'.repeat(9) }],
    ['long message', { message: 'x'.repeat(5001) }],
    ['object as text', { message: { text: 'Not plain text' } }],
  ]) {
    await t.test(label, async () => {
      const { request, mail } = createService({ configured: true });
      const result = await request('POST', '/tickets', { body: inquiry(changes) });
      assert.equal(result.status, 400);
      assert.ok(result.body.error);
      assert.equal(mail.length, 0);
      assert.equal((await get(request, await login(request))).total, 0);
    });
  }
});

test('honeypot never creates support work or triggers email', async () => {
  const { request, mail } = createService({ configured: true });
  await request('POST', '/tickets', { body: inquiry({ website: 'https://example.test/' }) });
  assert.equal(mail.length, 0);
  assert.equal((await get(request, await login(request))).total, 0);
});

test('only same-origin JSON submissions are accepted', async () => {
  const { request, mail } = createService({ configured: true });
  for (const [headers, status] of [
    [{ origin: 'https://other.example.test' }, 403],
    [{ origin: '' }, 403],
    [{ host: 'other.example.test', origin: 'https://other.example.test' }, 403],
    [{ 'content-type': 'text/plain' }, 415],
  ]) {
    const response = await request('POST', '/tickets', { body: inquiry(), headers });
    assert.equal(response.status, status);
  }
  assert.equal(mail.length, 0);
  const result = await request('POST', '/tickets', {
    body: inquiry(), headers: { 'content-type': 'Application/JSON; charset=UTF-8' },
  });
  assert.equal(result.status, 201);
});

test('concurrent duplicates and a later retry deliver one ticket and one email', async () => {
  const { request, mail } = createService({ configured: true });
  const body = inquiry();
  const send = () => request('POST', '/tickets', { body: { ...body } });
  const [a, b] = await Promise.all([send(), send()]);
  assert.deepEqual([a.status, b.status].sort(), [200, 201]);
  const retry = await send();
  assert.equal(retry.status, 200);
  assert.equal(a.body.id, b.body.id);
  assert.equal(retry.body.id, a.body.id);
  assert.equal(mail.length, 1);
  assert.equal((await get(request, await login(request))).total, 1);
});

test('reusing a request ID with a different recipient cannot redirect confirmation mail', async () => {
  const { request, mail } = createService({ configured: true });
  const body = inquiry();
  await submit(request, body);
  const changed = await request('POST', '/tickets', { body: { ...body, email: 'other@example.test' } });
  assert.equal(changed.status, 409);
  assert.equal(mail.length, 1);
  assert.equal(mail[0].to, body.email);
});

test('anonymous and invalid sessions cannot list, open or change tickets or access mail settings', async () => {
  const { request, mail } = createService({ configured: true });
  const receipt = await submit(request);
  const path = '/admin/tickets/' + receipt.id;
  const session = await request('GET', '/session');
  assert.equal(session.body.authenticated, false);
  assert.ok(!session.body.csrfToken);
  const denied = await request('POST', '/session', { body: { key: 'incorrect-key' } });
  assert.equal(denied.status, 401);
  assert.ok(!denied.body.csrfToken);
  for (const headers of [{}, { cookie: 'invalid=not-a-session' }]) {
    for (const route of ['/admin/tickets', path, '/admin/mail']) {
      const response = await request('GET', route, { headers });
      assert.equal(response.status, 401);
      assert.ok(!JSON.stringify(response.body).includes(inquiry().email));
    }
    assert.equal((await request('PATCH', path, { headers, body: { reply: 'Do not send' } })).status, 401);
  }
  assert.equal(mail.length, 1);
});

test('admin cookie is private, secure, and cleared on logout', async () => {
  const { request } = createService({ configured: true });
  const session = await request('POST', '/session', { body: { key: adminKey } });
  const cookie = session.headers['set-cookie'];
  assert.match(cookie, /^__Host-/);
  assert.match(cookie, /;\s*Path=\/(?:;|$)/i);
  assert.doesNotMatch(cookie, /;\s*Domain=/i);
  assert.match(cookie, /;\s*Secure\b/i);
  assert.match(cookie, /;\s*HttpOnly\b/i);
  assert.match(cookie, /;\s*SameSite=(Strict|Lax)\b/i);
  assert.match(session.headers['cache-control'], /no-store/);
  assert.ok(!JSON.stringify(session).includes(adminKey));
  const headers = { cookie: cookie.split(';')[0], 'x-csrf-token': session.body.csrfToken };
  const restored = await get(request, headers, '/session');
  assert.equal(restored.authenticated, true);
  assert.equal(restored.csrfToken, session.body.csrfToken);
  const logout = await request('DELETE', '/session', { headers });
  assert.ok([200, 204].includes(logout.status));
  assert.match(logout.headers['set-cookie'], /Max-Age=0/i);
  assert.equal((await request('GET', '/admin/tickets', { headers })).status, 401);
});

test('changing a ticket requires both its session cookie and a matching CSRF token', async () => {
  const { request, mail } = createService({ configured: true });
  const { id } = await submit(request);
  const headers = await login(request);
  const other = await login(request);
  const path = '/admin/tickets/' + id;
  const { ticket } = await get(request, headers, path);
  const body = { reply: 'Unapproved reply', updatedAt: ticket.updatedAt };
  for (const invalid of [
    { cookie: headers.cookie },
    { cookie: headers.cookie, 'x-csrf-token': other['x-csrf-token'] },
    { ...headers, origin: 'https://other.example.test' },
  ]) {
    assert.equal((await request('PATCH', path, { headers: invalid, body })).status, 403);
  }
  assert.equal(mail.length, 1);
  assert.equal((await get(request, headers, path)).ticket.updatedAt, ticket.updatedAt);
});

test('notes stay private, replies go only to the original sender, stale sends are rejected', async () => {
  const { request, mail } = createService({ configured: true });
  const body = inquiry();
  const { id } = await submit(request, body);
  const path = '/admin/tickets/' + id;
  const headers = await login(request);
  const { ticket } = await get(request, headers, path);
  const note = 'Internal review with the supervisor before delivery';
  const reply = 'The report is available in the production overview.';
  const patch = changes => request('PATCH', path, { headers, body: changes });
  const saved = await patch({ updatedAt: ticket.updatedAt, note });
  assert.equal(saved.status, 200);
  assert.ok(saved.body.events.some(e => e.kind === 'note' && e.body === note));
  assert.equal(mail.length, 1);
  assert.equal((await patch({ updatedAt: ticket.updatedAt, reply })).status, 409);
  assert.equal(mail.length, 1);

  const sent = await patch({ updatedAt: saved.body.ticket.updatedAt, reply });
  assert.equal(sent.status, 200);
  assert.ok(sent.body.events.some(e => e.kind === 'reply' && e.body === reply && e.emailStatus === 'sent'));
  assert.equal(mail.length, 2);
  assert.equal(mail[1].kind, 'reply');
  assert.equal(mail[1].to, body.email);
  assert.equal(mail[1].id, id);
  assert.equal(mail[1].body, reply);
  assert.ok(!JSON.stringify(mail).includes(note));
  assert.equal((await patch({ updatedAt: saved.body.ticket.updatedAt, reply })).status, 409);
  assert.equal(mail.length, 2);
});

test('the inbox supports triage, counts, paging and filtering by status and search text', async () => {
  const { request } = createService({ configured: true });
  const headers = await login(request);
  const first = await submit(request, inquiry({ subject: 'Exporting Dailies' }));
  const second = await submit(request, inquiry({ subject: 'Sharing a shot breakdown' }));
  const list = suffix => get(request, headers, '/admin/tickets?' + suffix);
  const path = '/admin/tickets/' + first.id;
  const { ticket } = await get(request, headers, path);
  const result = await request('PATCH', path, {
    headers, body: { status: 'in_progress', priority: 'urgent', updatedAt: ticket.updatedAt },
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.ticket.status, 'in_progress');
  assert.equal(result.body.ticket.priority, 'urgent');
  assert.ok(result.body.events.some(e => e.kind === 'change'));
  const page1 = await list('offset=0&limit=1');
  const page2 = await list('offset=1&limit=1');
  assert.equal(page1.counts.open, 1);
  assert.equal(page1.counts.in_progress, 1);
  assert.equal(page1.total, 2);
  assert.ok(!('message' in page1.tickets[0]));
  assert.ok(!('hash' in page1.tickets[0]));
  assert.equal(page1.tickets.length, 1);
  assert.equal(page2.tickets.length, 1);
  assert.deepEqual(new Set([page1.tickets[0].id, page2.tickets[0].id]), new Set([first.id, second.id]));
  assert.equal((await list('offset=2&limit=1')).tickets.length, 0);
  assert.deepEqual((await list('status=open')).tickets.map(t => t.id), [second.id]);
  assert.deepEqual((await list('q=DAILIES')).tickets.map(t => t.id), [first.id]);
  assert.equal((await list('status=open&q=dailies')).total, 0);
});

test('invalid ticket changes leave status, priority, history and mail untouched', async () => {
  const { request, mail } = createService({ configured: true });
  const { id } = await submit(request);
  const path = '/admin/tickets/' + id;
  const headers = await login(request);
  const before = await get(request, headers, path);
  for (const change of [
    { email: 'new@example.test' },
    { status: 'invalid' },
    { priority: 'invalid' },
    { reply: 'x'.repeat(4001) },
    { note: 'x'.repeat(4001) },
    { note: 'Team only', reply: 'Send to the requester' },
  ]) {
    const body = { ...change, updatedAt: before.ticket.updatedAt };
    const response = await request('PATCH', path, { headers, body });
    assert.equal(response.status, 400, Object.keys(change).join(', '));
  }
  assert.deepEqual(await get(request, headers, path), before);
  assert.equal(mail.length, 1);
});

test('competing replies from two admins commit and email exactly one response', async () => {
  const { request, mail } = createService({ configured: true });
  const { id } = await submit(request);
  const path = '/admin/tickets/' + id;
  const first = await login(request);
  const second = await login(request);
  const { ticket } = await get(request, first, path);
  const reply = (headers, text) => request('PATCH', path, {
    headers, body: { updatedAt: ticket.updatedAt, reply: text },
  });
  const results = await Promise.all([reply(first, 'First answer'), reply(second, 'Second answer')]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  const { events } = await get(request, first, path);
  const replies = events.filter(e => e.kind === 'reply');
  assert.equal(replies.length, 1);
  assert.equal(mail.length, 2);
  assert.equal(mail[1].body, replies[0].body);
  assert.equal(mail[1].body, results[0].status === 200 ? 'First answer' : 'Second answer');
});

test('unconfigured email leaves a durable ticket and a queued confirmation until admin setup', async () => {
  const { request, mail } = createService({ configured: false });
  const body = inquiry();
  const receipt = await submit(request, body);
  assert.equal(receipt.emailStatus, 'queued');
  assert.equal(mail.length, 0);
  const headers = await login(request);
  const path = '/admin/tickets/' + receipt.id;
  assert.equal((await get(request, headers, path)).ticket.emailStatus, 'queued');
  const settings = await get(request, headers, '/admin/mail');
  assert.equal(settings.configured, false);
  assert.equal(settings.queued, 1);

  const config = { region: 'in', token: 'placeholder-in-memory-only' };
  const configure = (auth, fields) => request('POST', '/admin/mail', { headers: auth, body: fields });
  assert.equal((await configure({}, config)).status, 401);
  assert.equal((await configure({ cookie: headers.cookie }, config)).status, 403);
  assert.equal((await configure(headers, { ...config, region: 'invalid' })).status, 400);
  assert.equal(mail.length, 0);
  const saved = await configure(headers, config);
  assert.equal(saved.status, 200);
  const active = await get(request, headers, '/admin/mail');
  assert.equal(active.configured, true);
  assert.equal(active.queued, 0);
  assert.ok(!JSON.stringify([saved.body, active]).includes(config.token));
  assert.deepEqual(mail.map(m => m.kind), ['test', 'confirmation']);
  assert.equal(mail[0].to, settings.from);
  assert.equal(mail[1].to, body.email);
  assert.equal(mail[1].id, receipt.id);
  assert.equal((await get(request, headers, path)).ticket.emailStatus, 'sent');
  const retry = await request('POST', '/tickets', { body });
  assert.equal(retry.status, 200);
  assert.equal(retry.body.emailStatus, 'sent');
  assert.equal(mail.length, 2);
});

test('invalid or oversized JSON requests create no ticket', async () => {
  const { request, mail } = createService({ configured: true });
  for (const [body, status] of [
    ['{invalid', 400],
    [null, 400],
    ['[]', 400],
    [inquiry({ unexpected: 'x'.repeat(32768) }), 413],
  ]) {
    assert.equal((await request('POST', '/tickets', { body })).status, status);
  }
  assert.equal(mail.length, 0);
  assert.equal((await get(request, await login(request))).total, 0);
});

test('expired sessions stop authenticating before scheduled cleanup', async t => {
  const { request, db } = createService();
  const headers = await login(request);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 24 * 60 * 60 * 1000);
  assert.equal((await get(request, headers, '/session')).authenticated, false);
  assert.equal((await request('GET', '/admin/tickets', { headers })).status, 401);
  assert.equal((await sweep(request)).status, 200);
  assert.equal((await db.query('sessions')).length, 0);
  assert.equal((await db.query('limits')).length, 0);
});

test('recipient throttling keeps an existing receipt retrievable and does not block other customers', async () => {
  const { request, mail } = createService({ configured: true });
  const first = inquiry();
  const receipt = await submit(request, first);
  for (let i = 1; i < 5; i++) await submit(request);
  const blocked = await request('POST', '/tickets', { body: inquiry({ email: first.email.toUpperCase() }) });
  assert.equal(blocked.status, 429);
  const retry = await request('POST', '/tickets', { body: first });
  assert.equal(retry.status, 200);
  assert.deepEqual(retry.body, receipt);
  await submit(request, inquiry({ email: 'editor@example.test' }));
  assert.equal(mail.length, 6);
  assert.equal((await get(request, await login(request))).total, 6);
});

test('login throttling is local to an address and expires', async t => {
  const { request } = createService();
  const body = { key: 'wrong' };
  for (let i = 0; i < 12; i++) {
    assert.equal((await request('POST', '/session', { body })).status, 401);
  }
  assert.equal((await request('POST', '/session', { body })).status, 429);
  const headers = { 'x-vercel-forwarded-for': '192.0.2.51' };
  assert.equal((await request('POST', '/session', { headers, body: { key: adminKey } })).status, 200);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 16 * 60 * 1000);
  await login(request);
});

test('an unsuccessful mail verification keeps the working configuration and hides the failed token', async () => {
  const token = 'not-a-real-token';
  const { request, mail } = createService({
    configured: true,
    send(config) {
      if (config.token === token) throw new Error('Provider rejected ' + token);
      return true;
    },
  });
  const headers = await login(request);
  const before = await get(request, headers, '/admin/mail');
  const rejected = await request('POST', '/admin/mail', { headers, body: { region: 'eu', token } });
  assert.equal(rejected.status, 422);
  assert.ok(!JSON.stringify(rejected).includes(token));
  assert.deepEqual(await get(request, headers, '/admin/mail'), before);
  assert.equal((await submit(request)).emailStatus, 'sent');
  assert.deepEqual(mail.map(m => m.kind), ['test', 'confirmation']);
});

test('only the scheduler can retry a due confirmation, and competing workers send it once', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let attempts = 0;
  const { request, mail } = createService({
    configured: true,
    send() {
      if (!attempts++) throw Object.assign(new Error('Temporary outage'), { retryable: true });
      return true;
    },
  });
  const receipt = await submit(request);
  assert.equal(receipt.emailStatus, 'queued');
  const headers = await login(request);
  assert.equal((await get(request, headers, '/admin/mail')).queued, 1);
  assert.equal((await sweep(request)).status, 200);
  assert.equal(mail.length, 1);
  now += 3 * 60 * 1000;
  for (const denied of [{}, headers, { authorization: 'Bearer ' + adminKey }]) {
    assert.equal((await request('POST', '/queue', { headers: denied })).status, 401);
  }
  assert.equal(mail.length, 1);
  const results = await Promise.all([sweep(request), sweep(request)]);
  assert.deepEqual(results.map(r => r.status), [200, 200]);
  assert.equal(mail.length, 2);
  assert.deepEqual(mail[0], mail[1]);
  assert.equal((await get(request, headers, '/admin/mail')).queued, 0);
  const { ticket } = await get(request, headers, '/admin/tickets/' + receipt.id);
  assert.equal(ticket.emailStatus, 'sent');
});

for (const status of ['failed', 'uncertain']) {
  test('confirmation marked ' + status + ' stays on the ticket without automatic resends', async t => {
    const { request, mail } = createService({
      configured: true,
      send() {
        throw Object.assign(new Error('Provider details'), { uncertain: status === 'uncertain' });
      },
    });
    const body = inquiry();
    const receipt = await submit(request, body);
    assert.equal(receipt.emailStatus, status);
    const now = Date.now();
    t.mock.method(Date, 'now', () => now + 60 * 60 * 1000);
    assert.equal((await sweep(request)).status, 200);
    const replay = await request('POST', '/tickets', { body });
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body, receipt);
    assert.equal(mail.length, 1);
    const headers = await login(request);
    const { ticket } = await get(request, headers, '/admin/tickets/' + receipt.id);
    assert.equal(ticket.emailStatus, status);
    assert.equal((await get(request, headers, '/admin/mail')).queued, 0);
  });
}
