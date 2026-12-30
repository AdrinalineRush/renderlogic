'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { memory, createService, cronKey } = require('./fixture.cjs');
const { runQueue, slotAt } = require('../api/_lib/queue-run.js');
const { service } = require('../api/_lib/service.js');
const { queue, job } = require('../api/_lib/queue.js');
const { create } = require('../api/_lib/common.js');

const minute = 60_000;
const slot = Date.parse('2026-12-30T12:13:00Z');
const planned = slot + 5 * minute;
const gate = 'stats/queueGate';
const ok = { ok: true, attention: false };
const warning = { ok: false, attention: true };

function setup(t) {
  let now = planned;
  t.mock.method(Date, 'now', () => now);
  const db = memory();
  const sweep = t.mock.fn(async () => ok);
  const purge = t.mock.fn(async () => {});
  return {
    db, sweep, purge,
    at(time) { now = time; },
    run(source, time = planned) { return runQueue(db, { sweep }, { purge }, source, time); },
  };
}

test('two clocks racing and replaying a request process a due delivery exactly once', async t => {
  const { db, purge } = setup(t);
  const id = 'RL-0123456789ABCDEF';
  await db.commit([
    create('config/mail', { region: 'in', token: 'mock-only' }),
    create('tickets/' + id, { id, email: 'test@example.invalid', emailStatus: 'queued' }),
    create('tickets/' + id + '/history/created', { kind: 'created', emailStatus: 'queued' }),
    job(id, 'created'),
  ]);
  const send = t.mock.fn(async () => true);
  const mail = queue(db, send);
  const sweep = t.mock.method(mail, 'sweep');
  const results = await Promise.all(Array.from({ length: 24 }, (_, i) =>
    runQueue(db, mail, { purge }, i % 2 ? 'github' : 'standby', planned)));
  for (const result of results) assert.deepEqual(result, ok);
  assert.equal(send.mock.callCount(), 1);
  assert.equal(sweep.mock.callCount(), 1);
  assert.equal(purge.mock.callCount(), 1);
  assert.equal((await db.read(gate)).data.completed, slot);
  assert.equal((await db.read('tickets/' + id)).data.emailStatus, 'sent');
  assert.equal((await db.query('deliveries')).length, 0);
});

test('the full standby jitter window stays inside the same GitHub slot, including midnight', async t => {
  const { at, run, sweep } = setup(t);
  const evening = Date.parse('2026-12-30T23:43:00Z');
  for (const start of [slot, slot + 30 * minute, evening, evening + 30 * minute]) {
    assert.equal(slotAt(start - 1), start - 30 * minute);
    assert.equal(slotAt(start), start);
    const scheduled = start + 5 * minute;
    at(scheduled + 15 * minute);
    assert.deepEqual(await run('standby', scheduled), ok);
    at(start + 30 * minute - 1);
    assert.deepEqual(await run('github'), ok);
  }
  assert.equal(sweep.mock.callCount(), 4);
});

test('old, reordered, invalid and future standby events cannot claim or replay work', async t => {
  const { db, at, run, sweep } = setup(t);
  for (const time of [NaN, null, planned - 30 * minute, planned + 1, planned + 30 * minute])
    assert.deepEqual(await run('standby', time), ok);
  assert.equal((await db.read(gate)).data, null);
  at(planned + 60 * minute);
  await run('standby', planned + 60 * minute);
  const latest = await db.read(gate);
  for (const time of [planned, planned + 30 * minute, planned + 60 * minute])
    await run('standby', time);
  // A worker with a clock behind the completed interval cannot move it backwards.
  at(planned);
  await run('github');
  assert.deepEqual(await db.read(gate), latest);
  assert.equal(sweep.mock.callCount(), 1);
});

test('an active lease blocks all workers, and a stale owner cannot overwrite its replacement', async t => {
  const { db, at, run, sweep } = setup(t);
  let release, entered;
  const blocked = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  sweep.mock.mockImplementationOnce(async () => {
    entered();
    await blocked;
    return warning;
  });
  const original = run('github');
  await started;
  const { until } = (await db.read(gate)).data;
  at(until - 1);
  await run('manual');
  await run('standby');
  assert.equal(sweep.mock.callCount(), 1);
  at(until + 1);
  await run('standby');
  const recovered = await db.read(gate);
  assert.equal(recovered.data.source, 'standby');
  assert.equal(recovered.data.completed, slot);
  release();
  await assert.rejects(original, /lease lost/i);
  assert.deepEqual(await db.read(gate), recovered);
  assert.equal(sweep.mock.callCount(), 2);
});

test('a failed sweep releases its slot and the other clock can recover once', async t => {
  const { db, run, sweep } = setup(t);
  sweep.mock.mockImplementationOnce(async () => { throw Error('database unavailable'); });
  await assert.rejects(run('github'), /database unavailable/);
  const failed = (await db.read(gate)).data;
  assert.equal(failed.completed, undefined);
  assert.equal(failed.owner, undefined);
  assert.equal(failed.until, undefined);
  await run('standby');
  await run('github');
  assert.equal(sweep.mock.callCount(), 2);
  assert.equal((await db.read(gate)).data.source, 'standby');
});

test('a cleanup failure raises attention without preventing delivery work', async t => {
  const { run, purge, sweep } = setup(t);
  purge.mock.mockImplementationOnce(async () => { throw Error('purge interrupted'); });
  assert.deepEqual(await run('github'), warning);
  await run('standby');
  assert.equal(sweep.mock.callCount(), 1);
});

test('a standby warning reaches GitHub once even if the next scheduled interval has started', async t => {
  const { at, run, sweep } = setup(t);
  sweep.mock.mockImplementationOnce(async () => warning);
  assert.deepEqual(await run('standby'), warning);
  at(planned + 30 * minute);
  await run('standby', planned + 30 * minute);
  const reports = await Promise.all([run('github'), run('github')]);
  assert.equal(reports.filter(result => result.attention).length, 1);
  assert.deepEqual(await run('github'), ok);
  assert.equal(sweep.mock.callCount(), 2);
});

test('the public queue requires a token, and only explicit workflow_dispatch bypasses slot deduplication', async t => {
  t.mock.method(Date, 'now', () => planned);
  const { db } = createService();
  // Bypass the fixture header defaults to test old workflows that omit the trigger.
  const handle = service(db, async () => assert.fail('Unexpected delivery'));
  const post = headers => handle('POST', '/queue', { headers });
  const trigger = 'x-rl-queue-trigger';
  const auth = { authorization: 'Bearer ' + cronKey };
  for (const headers of [{}, { [trigger]: 'workflow_dispatch' }, { authorization: 'Bearer ' + 'x'.repeat(43) }])
    assert.equal((await post(headers)).status, 401);
  assert.equal((await db.read(gate)).data, null);
  assert.deepEqual((await post(auth)).body, ok);
  const first = await db.read(gate);
  assert.equal(first.data.source, 'github');
  for (const headers of [auth, { ...auth, [trigger]: 'schedule' }, { ...auth, [trigger]: 'unknown' }])
    assert.deepEqual((await post(headers)).body, ok);
  assert.deepEqual(await db.read(gate), first);
  assert.deepEqual((await post({ ...auth, [trigger]: 'workflow_dispatch' })).body, ok);
  assert.equal((await db.read(gate)).data.source, 'manual');
});

test('real Vercel SDK rejects invalid events, accepts only the production standby and deduplicates replays', async t => {
  const { db } = setup(t);
  const network = t.mock.method(globalThis, 'fetch', async () => { throw Error('Network disabled'); });
  const firestore = require('../api/_lib/firestore.js');
  for (const method of ['read', 'query', 'commit']) t.mock.method(firestore, method, db[method]);
  const originalEnv = process.env.VERCEL_ENV;
  t.after(() => {
    if (originalEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = originalEnv;
  });
  const config = require('../vercel.json');
  const name = 'support-standby';
  assert.equal(config.schedules[name].function, 'api/queue-standby');
  assert.deepEqual(config.functions['api/queue-standby.mjs'].experimentalTriggers, [{ type: 'schedule/v1beta' }]);
  const { POST } = await import('../api/queue-standby.mjs');
  const headers = {
    'ce-specversion': '1.0',
    'ce-type': 'com.vercel.schedule.v1beta',
    'ce-source': 'https://example.invalid/schedules/test',
    'ce-id': 'execution-test',
    'ce-vssscheduledat': new Date(planned).toISOString(),
    'ce-vssscheduleid': 'schedule-test',
    'ce-vssschedulename': name,
    'ce-vssnamespace': 'default',
    'ce-vssschedulesource': 'static',
    'ce-vssexpression': config.schedules[name].schedule,
  };
  const dispatch = fields => POST(new Request('https://example.invalid/', { method: 'POST', headers: fields }));
  process.env.VERCEL_ENV = 'production';
  for (const key of Object.keys(headers)) {
    const missing = { ...headers };
    delete missing[key];
    assert.equal((await dispatch(missing)).status, 400);
  }
  for (const invalid of [{ 'ce-vssscheduledat': 'bad' }, { 'ce-specversion': '2.0' }, { 'ce-type': 'other' }])
    assert.equal((await dispatch({ ...headers, ...invalid })).status, 400);
  for (const key of ['ce-vssschedulename', 'ce-vssnamespace', 'ce-vssschedulesource', 'ce-vssexpression'])
    await assert.rejects(dispatch({ ...headers, [key]: 'wrong' }), /Unexpected standby trigger/);
  process.env.VERCEL_ENV = 'preview';
  await assert.rejects(dispatch(headers), /Unexpected standby trigger/);
  assert.equal(firestore.read.mock.callCount(), 0);
  process.env.VERCEL_ENV = 'production';
  assert.equal((await dispatch(headers)).status, 200);
  const first = await db.read(gate);
  assert.equal(first.data.source, 'standby');
  assert.equal(first.data.completed, slot);
  assert.equal((await dispatch(headers)).status, 200);
  assert.deepEqual(await db.read(gate), first);
  assert.equal(network.mock.callCount(), 0);
});
