'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { memory } = require('./fixture.cjs');
const { create } = require('../api/_lib/common.js');
const { job, queue } = require('../api/_lib/queue.js');
const { sendMail } = require('../api/_lib/mail.js');

const id = 'RL-0123456789ABCDEF';
const ticket = 'tickets/' + id;
const history = ticket + '/history/created';
const partnership = 'FP-1234567890ABCDEF';
const config = () => create('config/mail', { region: 'in', token: 'mock-only' });
const parent = (emailStatus = 'queued') =>
  create(ticket, { id, emailStatus, email: 'synthetic@example.invalid' });
const entry = (emailStatus = 'queued') => create(history, { kind: 'created', emailStatus });

test('missing or terminal delivery targets are retired without sending or changing final states', async () => {
  for (const abandoned of [false, true]) {
    for (const [task, ...rows] of [
      [job(id, 'created')],
      [job(id, 'created'), entry()],
      [job(id, 'created'), parent()],
      [job(id, 'created'), parent('sent'), entry()],
      [job(id, 'created'), parent(), entry('failed')],
      [job(id, 'created'), parent('uncertain'), entry('sent')],
      [job(id, 'reply-id'), parent('sent')],
      [job(id, 'reply-id'), create(ticket + '/history/reply-id', { kind: 'reply', emailStatus: 'queued' })],
      [job(partnership, 'partnership')],
      [job(partnership, 'partnership'), create('partnerships/' + partnership, {
        id: partnership, emailStatus: 'sent', expires: Date.now() + 86400000,
      })],
    ]) {
      const db = memory();
      if (abandoned) Object.assign(task.data, { sending: true, attempts: 1, due: Date.now() - 1 });
      await db.commit([config(), ...rows, task]);
      let calls = 0;
      const q = queue(db, async () => { calls++; return true; });
      assert.equal(await q.attempt(task.path), 'uncertain');
      assert.equal((await db.read(task.path)).data, null);
      for (const row of rows) {
        const saved = await db.read(row.path);
        assert.deepEqual(saved.data, {
          ...row.data, emailStatus: row.data.emailStatus === 'queued' ? 'uncertain' : row.data.emailStatus,
        });
      }
      const marker = await db.read('stats/mailIssue');
      assert.deepEqual(Object.keys(marker.data), ['at']);
      await q.attempt(task.path);
      assert.equal(calls, 0);
      assert.deepEqual(await db.read('stats/mailIssue'), marker);
    }
  }
});

test('a misplaced copy cannot send or quarantine the original event', async () => {
  const db = memory();
  const original = job(id, 'created');
  const copy = { ...job(id, 'created'), path: 'deliveries/stray' };
  await db.commit([config(), parent(), entry(), original, copy]);
  let calls = 0;
  const q = queue(db, async () => { calls++; return true; });
  assert.equal(await q.attempt(copy.path), 'uncertain');
  assert.equal((await db.read(copy.path)).data, null);
  assert.equal(calls, 0);
  assert.equal(await q.attempt(original.path), 'sent');
  assert.equal(calls, 1);
});

test('a stale orphan cannot interrupt delivery of another job or poison later sweeps', async () => {
  const db = memory();
  const orphan = job('RL-1111111111111111', 'created');
  Object.assign(orphan.data, { sending: true, due: 1, attempts: 1 });
  await db.commit([config(), parent(), entry(), job(id, 'created'), orphan]);
  const sent = [];
  const q = queue(db, async (_, mail) => { sent.push(mail.id); return true; });
  assert.deepEqual(await q.sweep(), { ok: false, attention: true });
  assert.deepEqual(await q.sweep(), { ok: true, attention: false });
  assert.deepEqual(sent, [id]);
  assert.deepEqual(await db.query('deliveries'), []);
});

test('a competing final status during a throttled response cannot be overwritten or retried', async () => {
  const db = memory();
  const task = job(id, 'created');
  await db.commit([config(), parent(), entry(), task]);
  let calls = 0;
  const q = queue(db, async () => {
    calls++;
    const row = await db.read(history);
    row.data.emailStatus = 'sent';
    await db.commit([row]);
    throw Object.assign(Error('rate limited'), { retryable: true });
  });
  assert.equal(await q.attempt(task.path), 'uncertain');
  assert.equal((await db.read(history)).data.emailStatus, 'sent');
  assert.equal((await db.read(ticket)).data.emailStatus, 'uncertain');
  assert.equal((await db.read(task.path)).data, null);
  await q.attempt(task.path);
  assert.equal(calls, 1);
});

test('429 backs off and competing retries never replay an ambiguous gateway response', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () =>
    new Response('private provider detail', { status: ++calls === 1 ? 429 : 504 }));
  const db = memory();
  const task = job(id, 'created');
  await db.commit([config(), parent(), entry(), task]);
  const q = queue(db, sendMail);
  assert.equal(await q.attempt(task.path), 'queued');
  assert.equal((await db.read(task.path)).data.due, now + 120000);
  now += 119999;
  await q.attempt(task.path);
  assert.equal(calls, 1);
  now++;
  await Promise.all([q.attempt(task.path), q.attempt(task.path)]);
  assert.equal((await db.read(ticket)).data.emailStatus, 'uncertain');
  assert.equal((await db.read(history)).data.emailStatus, 'uncertain');
  assert.deepEqual((await db.read('stats/mailIssue')).data, { at: now });
  assert.equal((await db.read(task.path)).data, null);
  now += 86400000;
  await q.attempt(task.path);
  assert.equal(calls, 2);
});
