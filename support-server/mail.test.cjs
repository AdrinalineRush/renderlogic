'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeConfig, sendMail } = require('../api/_lib/mail.js');

const config = { region: 'in', token: 'synthetic-test-token' };
const ticket = { id: 'RL-251219_A0', to: 'artist+demo@example.org', kind: 'confirmation' };
const sender = { name: 'RenderLogic Support', address: 'contact@renderlogic.in' };
const accepted = { data: [{ code: 'EM_104', message: 'OK' }], message: 'OK', request_id: 'demo' };

function mockProvider(t, respond = () => Response.json(accepted, { status: 201 })) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, ...options, payload: JSON.parse(options.body) });
    return respond();
  });
  return requests;
}

function checkError(retryable = false, uncertain = false) {
  return error => {
    assert.ok(error instanceof Error);
    assert.equal(error.retryable, retryable);
    assert.equal(error.uncertain, uncertain);
    assert.equal(error.cause, undefined);
    assert.doesNotMatch(error.stack + JSON.stringify(error), /synthetic-test-token|example\.org|private detail/);
    return true;
  };
}

test('normalizeConfig supports a bare token and copied Zoho authorization prefix', () => {
  for (const prefix of ['', 'Zoho-enczapikey ', 'authorization: ZOHO-ENCZAPIKEY  ']) {
    assert.deepEqual(normalizeConfig({
      token: '  ' + prefix + config.token + '  ', region: ' IN ', extra: 'ignored'
    }), config);
  }
});

test('rejects invalid tokens and unsupported regions before any network call', async t => {
  const requests = mockProvider(t);
  for (const invalid of [
    null, {}, { token: config.token },
    ...[false, '', 'uk', 'in.example.org', 'eu/other', 'com#junk'].map(region => ({ ...config, region })),
    ...[null, 7, '', ' ', 'Zoho-enczapikey  ', 'Bearer copy', 'a\nb', 'a\r\n',
      'a\x00', 'a\to', 'a'.repeat(2049)].map(token => ({ ...config, token }))
  ]) {
    assert.throws(() => normalizeConfig(invalid), checkError());
    await assert.rejects(sendMail(invalid, ticket), checkError());
  }
  assert.equal(requests.length, 0);
});

test('confirmation includes only the ticket ID in fixed copy and uses an allowlisted endpoint', async t => {
  const requests = mockProvider(t);
  for (const region of ['in', 'com', 'eu']) {
    assert.equal(await sendMail({ region, token: 'Zoho-enczapikey ' + config.token }, {
      ...ticket, body: 'private detail', subject: 'private detail', name: 'private detail',
      from: ticket.to, cc: [ticket.to], bcc: [ticket.to], reply_to: [ticket.to]
    }), true);
    const req = requests.at(-1);
    assert.equal(req.url, 'https://cpaas.zoho.' + region + '/v1.1/email');
    assert.equal(req.method, 'POST');
    assert.equal(req.redirect, 'manual');
    assert.ok(req.signal instanceof AbortSignal);
    assert.equal(req.headers.Authorization, 'Zoho-enczapikey ' + config.token);
    assert.equal(req.headers.Accept, 'application/json');
    assert.equal(req.headers['Content-Type'], 'application/json');
    assert.deepEqual(req.payload.from, sender);
    assert.deepEqual(req.payload.reply_to, [sender]);
    assert.deepEqual(req.payload.to, [{ email_address: { address: ticket.to } }]);
    assert.ok(req.payload.subject.includes(ticket.id));
    assert.ok(req.payload.textbody.includes(ticket.id));
    assert.equal(req.payload.track_clicks, false);
    assert.equal(req.payload.track_opens, false);
    assert.doesNotMatch(req.body, /private detail|synthetic-test-token|htmlbody|"[b]?cc"/);
  }
  assert.equal(requests.length, 3);
});

test('film and finishing briefs use brief wording while software support keeps its ticket wording', async t => {
  const requests = mockProvider(t);
  for (const category of ['film', 'vfx']) {
    await sendMail(config, { ...ticket, category, body: 'private detail' });
    const { payload } = requests.at(-1);
    assert.equal(payload.subject, '[' + ticket.id + '] We received your brief');
    assert.deepEqual(payload.from, { ...sender, name: 'RenderLogic' });
    assert.deepEqual(payload.reply_to, [payload.from]);
    assert.ok(payload.textbody.includes('reference is ' + ticket.id));
    assert.doesNotMatch(payload.textbody, /ticket|support|private detail|within \d|hours|working day/i);
    await sendMail(config, { ...ticket, category, kind: 'reply', body: 'A personal reply.' });
    assert.equal(requests.at(-1).payload.subject, '[' + ticket.id + '] RenderLogic: about your brief');
    assert.equal(requests.at(-1).payload.textbody, 'A personal reply.');
  }
  for (const category of [undefined, 'support', 'demo', 'film\r\nBcc: x', ['film']]) {
    await sendMail(config, { ...ticket, category });
    assert.match(requests.at(-1).payload.subject, /support request/);
    assert.deepEqual(requests.at(-1).payload.from, sender);
  }
  // A category can never change what an internal message says or who receives it.
  await sendMail(config, { kind: 'test', category: 'film' });
  assert.deepEqual(requests.at(-1).payload.from, sender);
  assert.deepEqual(requests.at(-1).payload.to, [{ email_address: { address: sender.address } }]);
});

test('test mode can only send fixed copy to the RenderLogic mailbox', async t => {
  const requests = mockProvider(t);
  await sendMail(config, { ...ticket, kind: 'test', body: 'private detail' });
  await sendMail(config, { kind: 'test' });
  assert.deepEqual(requests[0].payload, requests[1].payload);
  assert.deepEqual(requests[0].payload.to, [{ email_address: { address: sender.address } }]);
  assert.doesNotMatch(requests[0].body, /example\.org|private detail|RL-251219_A0/);
});

test('reply is plain text and targets a single recipient', async t => {
  const requests = mockProvider(t);
  const body = 'Hello 👋\n\nYour filename contains <clip>.';
  await sendMail(config, { ...ticket, kind: 'reply', body });
  const message = requests[0].payload;
  assert.deepEqual(message.to, [{ email_address: { address: ticket.to } }]);
  assert.deepEqual(message.reply_to, [sender]);
  assert.ok(message.subject.includes(ticket.id));
  assert.equal(message.textbody, body);
  assert.equal(message.htmlbody, undefined);
});

test('malformed recipients, IDs, kinds and replies never reach the provider', async t => {
  const requests = mockProvider(t);
  for (const invalid of [
    { kind: 'note' }, { kind: 'arbitrary' }, { kind: undefined },
    ...[undefined, '', 'foo@bar', 'a@@b.com', 'a@b.com,c@example.org',
      'a@b.com\r\nCc: c@example.org', 'Display <a@b.com>', 'a'.repeat(255) + '@example.org'].map(to => ({ to })),
    ...[undefined, 42, '', 'id\r\nSubject: injected', 'id with spaces', 'a'.repeat(97)].map(id => ({ id })),
    ...[undefined, false, '', '\n \t', 'a'.repeat(4001)].map(body => ({ kind: 'reply', body }))
  ]) {
    await assert.rejects(sendMail(config, { ...ticket, ...invalid }), checkError());
  }
  assert.equal(requests.length, 0);
});

test('retry only explicit throttling and quarantine ambiguous server or gateway failures', async t => {
  let status;
  const requests = mockProvider(t, () => new Response(config.token + ticket.to, { status }));
  for (status of [302, 400, 401, 403, 404, 408, 422, 429, 500, 502, 503, 504]) {
    await assert.rejects(sendMail(config, ticket), checkError(status === 429, status === 408 || status >= 500));
  }
  assert.equal(requests.length, 12);
});

test('ambiguous successes are never reported as sent or safe for automatic retries', async t => {
  const results = [
    Response.json(accepted, { status: 200 }),
    Response.json(accepted, { status: 202 }),
    new Response(null, { status: 204 }),
    new Response(config.token + ticket.to, { status: 201 }),
    ...[null, {}, { data: [] }, { data: [null] }, { data: [{ code: 'unexpected' }] },
      { ...accepted, error: 'private detail' }].map(value => Response.json(value, { status: 201 }))
  ];
  const requests = mockProvider(t, () => results.shift());
  const count = results.length;
  for (let index = 0; index < count; index++) {
    await assert.rejects(sendMail(config, ticket), checkError(false, true));
  }
  assert.equal(requests.length, count);
});

test('a connection failure or timeout may follow acceptance and cannot leak raw exceptions', async t => {
  let error;
  const requests = mockProvider(t, () => { throw error; });
  for (error of [new Error(config.token + ticket.to), new DOMException('private detail', 'TimeoutError')]) {
    await assert.rejects(sendMail(config, ticket), checkError(false, true));
  }
  assert.equal(requests.length, 2);
});
