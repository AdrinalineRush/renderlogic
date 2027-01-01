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

async function dueDelivery(db) {
  const id = 'RL-0123456789ABCDEF';
  await db.commit([
    create('config/mail', { region: 'in', token: 'mock-only' }),
    create('tickets/' + id, { id, email: 'test@example.invalid', emailStatus: 'queued' }),
    create('tickets/' + id + '/history/created', { kind: 'created', emailStatus: 'queued' }),
    job(id, 'created'),
  ]);
  return { id, path: 'deliveries/' + id + '-created' };
}

test('two clocks racing and replaying a request process a due delivery exactly once', async t => {
  const { db, purge } = setup(t);
  const { id } = await dueDelivery(db);
  const send = t.mock.fn(async () => true);
  const mail = queue(db, send);
  const sweep = t.mock.method(mail, 'sweep');
  const results = await Promise.all(Array.from({ length: 24 }, (_, i) =>
    runQueue(db, mail, { purge }, i % 2 ? 'github' : 'vercel', planned)));
  for (const result of results) assert.deepEqual(result, ok);
  assert.equal(send.mock.callCount(), 1);
  assert.equal(sweep.mock.callCount(), 1);
  assert.equal(purge.mock.callCount(), 1);
  assert.equal((await db.read(gate)).data.completed, slot);
  assert.equal((await db.read(gate)).data.source, 'vercel');
  assert.equal((await db.read('tickets/' + id)).data.emailStatus, 'sent');
  assert.equal((await db.query('deliveries')).length, 0);
});

test('Vercel owns the full jitter window and keeps existing keys, including midnight', async t => {
  const { at, run, sweep } = setup(t);
  const evening = Date.parse('2026-12-30T23:43:00Z');
  for (const start of [slot, slot + 30 * minute, evening, evening + 30 * minute]) {
    const scheduled = start + 5 * minute;
    assert.equal(slotAt(scheduled - 1), start - 30 * minute);
    assert.equal(slotAt(scheduled), start);
    at(scheduled + 15 * minute);
    assert.deepEqual(await run('vercel', scheduled), ok);
    at(start + 30 * minute);
    assert.deepEqual(await run('github'), ok);
  }
  assert.equal(sweep.mock.callCount(), 4);
});

test('old, reordered, invalid and future primary events cannot claim or replay work', async t => {
  const { db, at, run, sweep } = setup(t);
  for (const time of [NaN, null, planned - 30 * minute, planned + 1, planned + 30 * minute])
    assert.deepEqual(await run('vercel', time), ok);
  assert.equal((await db.read(gate)).data, null);
  at(planned + 60 * minute);
  await run('vercel', planned + 60 * minute);
  const latest = await db.read(gate);
  for (const time of [planned, planned + 30 * minute, planned + 60 * minute])
    await run('vercel', time);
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
  const original = run('vercel');
  await started;
  const { until } = (await db.read(gate)).data;
  at(until - 1);
  await run('manual');
  await run('vercel');
  assert.equal(sweep.mock.callCount(), 1);
  await run('github');
  at(until + 1);
  await run('github');
  const recovered = await db.read(gate);
  assert.equal(recovered.data.source, 'github');
  assert.equal(recovered.data.completed, slot);
  release();
  await assert.rejects(original, /lease lost/i);
  assert.deepEqual(await db.read(gate), recovered);
  assert.equal(sweep.mock.callCount(), 2);
});

test('a failed sweep releases its slot and the other clock can recover once', async t => {
  const { db, run, sweep } = setup(t);
  sweep.mock.mockImplementationOnce(async () => { throw Error('database unavailable'); });
  await assert.rejects(run('vercel'), /database unavailable/);
  const failed = (await db.read(gate)).data;
  assert.equal(failed.completed, undefined);
  assert.equal(failed.owner, undefined);
  assert.equal(failed.until, undefined);
  await run('github');
  await run('vercel');
  assert.equal(sweep.mock.callCount(), 2);
  assert.equal((await db.read(gate)).data.source, 'github');
});

test('a cleanup failure raises attention without preventing delivery work', async t => {
  const { run, purge, sweep } = setup(t);
  purge.mock.mockImplementationOnce(async () => { throw Error('purge interrupted'); });
  assert.deepEqual(await run('vercel'), warning);
  assert.deepEqual(await run('github'), warning);
  assert.deepEqual(await run('github'), ok);
  assert.equal(sweep.mock.callCount(), 1);
});

test('a primary warning reaches GitHub once even if the next scheduled interval has started', async t => {
  const { at, run, sweep } = setup(t);
  sweep.mock.mockImplementationOnce(async () => warning);
  assert.deepEqual(await run('vercel'), warning);
  at(planned + 30 * minute);
  await run('vercel', planned + 30 * minute);
  const reports = await Promise.all([run('github'), run('github')]);
  assert.equal(reports.filter(result => result.attention).length, 1);
  assert.deepEqual(await run('github'), ok);
  assert.equal(sweep.mock.callCount(), 2);
});

test('the public queue requires a token, and only explicit workflow_dispatch bypasses slot deduplication', async t => {
  let now = planned;
  t.mock.method(Date, 'now', () => now);
  const { db } = createService();
  // Bypass the fixture header defaults to test old workflows that omit the trigger.
  const handle = service(db, async () => assert.fail('Unexpected delivery'));
  const post = headers => handle('POST', '/queue', { headers });
  const trigger = 'x-rl-queue-trigger';
  const auth = { authorization: 'Bearer ' + cronKey };
  for (const headers of [{}, { [trigger]: 'workflow_dispatch' }, { authorization: 'Bearer ' + 'x'.repeat(43) }])
    assert.equal((await post(headers)).status, 401);
  assert.equal((await db.read(gate)).data, null);
  for (const mode of ['vercel', 'schedule', 'unknown']) {
    assert.deepEqual((await post({ ...auth, [trigger]: mode })).body, ok);
    assert.equal((await db.read(gate)).data, null);
  }
  now += 25 * minute;
  assert.deepEqual((await post(auth)).body, ok);
  const first = await db.read(gate);
  assert.equal(first.data.source, 'github');
  for (const headers of [auth, { ...auth, [trigger]: 'schedule' }, { ...auth, [trigger]: 'unknown' }])
    assert.deepEqual((await post(headers)).body, ok);
  assert.deepEqual(await db.read(gate), first);
  assert.deepEqual((await post({ ...auth, [trigger]: 'workflow_dispatch' })).body, ok);
  assert.equal((await db.read(gate)).data.source, 'manual');
});

test('real Vercel SDK rejects invalid events, accepts only the production primary and deduplicates replays', async t => {
  let now = planned;
  t.mock.method(Date, 'now', () => now);
  const { db, request, mail } = createService();
  const backup = () => request('POST', '/queue', { headers: {
    authorization: 'Bearer ' + cronKey, 'x-rl-queue-trigger': 'schedule',
  } });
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
  assert.equal(config.schedules[name].schedule, '18,48 * * * *');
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
    await assert.rejects(dispatch({ ...headers, [key]: 'wrong' }), /Unexpected primary trigger/);
  process.env.VERCEL_ENV = 'preview';
  await assert.rejects(dispatch(headers), /Unexpected primary trigger/);
  assert.equal(firestore.read.mock.callCount(), 0);
  process.env.VERCEL_ENV = 'production';
  assert.equal((await dispatch(headers)).status, 200);
  const first = await db.read(gate);
  assert.equal(first.data.source, 'vercel');
  assert.equal(first.data.completed, slot);
  assert.equal((await dispatch(headers)).status, 200);
  assert.deepEqual(await db.read(gate), first);
  now += 25 * minute;
  assert.deepEqual((await backup()).body, ok);
  assert.deepEqual(await db.read(gate), first);

  // Miss a primary, then deliver a late copy of its event after recovery.
  now += 30 * minute;
  const { id } = await dueDelivery(db);
  assert.deepEqual((await backup()).body, ok);
  const second = await db.read(gate);
  assert.equal(second.data.source, 'github');
  assert.equal(second.data.completed, slot + 30 * minute);
  assert.equal((await dispatch({ ...headers, 'ce-id': 'late',
    'ce-vssscheduledat': new Date(planned + 30 * minute).toISOString() })).status, 200);
  assert.deepEqual(await db.read(gate), second);
  now += 5 * minute;
  assert.equal((await dispatch({ ...headers, 'ce-id': 'on-time',
    'ce-vssscheduledat': new Date(now).toISOString() })).status, 200);
  assert.equal((await db.read(gate)).data.source, 'vercel');
  assert.equal(mail.length, 1);
  assert.equal(mail[0].id, id);
  assert.equal(network.mock.callCount(), 0);
});

test('GitHub defers within the primary window, then recovers once if Vercel never came', async t => {
  const { at, run, db, sweep } = setup(t);
  at(planned + 20 * minute - 1);
  await run('github');
  assert.equal(sweep.mock.callCount(), 0);
  at(planned + 20 * minute);
  await run('github');
  at(planned + 25 * minute);
  await run('github');
  await run('vercel');
  assert.equal(sweep.mock.callCount(), 1);
  assert.equal((await db.read(gate)).data.source, 'github');
  at(planned + 30 * minute);
  await run('github'); // A delayed backup entered the next interval.
  assert.equal(sweep.mock.callCount(), 1);
  await run('vercel', planned + 30 * minute);
  assert.equal(sweep.mock.callCount(), 2);
  assert.equal((await db.read(gate)).data.source, 'vercel');
});

test('an on-time backup covers only the preceding Vercel event across midnight', async t => {
  const { at, run, db, sweep } = setup(t);
  const first = Date.parse('2027-01-01T23:48:00Z');
  for (const scheduled of [first, first + 30 * minute]) {
    at(scheduled + 25 * minute);
    await run('github');
    await run('vercel', scheduled);
    const row = await db.read(gate);
    assert.equal(row.data.completed, scheduled - 5 * minute);
    assert.equal(row.data.source, 'github');
  }
  assert.equal(sweep.mock.callCount(), 2);
});

test('a complete missed interval permits one early recovery without replaying history', async t => {
  const { at, run, db, sweep } = setup(t);
  await run('vercel');
  at(planned + 67 * minute);
  await run('github');
  await run('vercel', planned + 60 * minute);
  await run('github');
  const row = await db.read(gate);
  assert.equal(row.data.completed, slot + 60 * minute);
  assert.equal(row.data.source, 'github');
  assert.equal(sweep.mock.callCount(), 2);
});

test('a pre-deployment completion suppresses both clocks even if ahead of the new boundary', async t => {
  const { at, run, db, sweep } = setup(t);
  await db.commit([create(gate, { source: 'standby', completed: slot, pending: true })]);
  at(slot + minute);
  await run('github');
  await run('manual');
  at(planned);
  await run('vercel');
  at(planned + 25 * minute);
  assert.deepEqual(await run('github'), warning);
  assert.deepEqual(await run('github'), ok);
  assert.equal(sweep.mock.callCount(), 0);
  assert.equal((await db.read(gate)).data.source, 'standby');
  at(planned + 30 * minute);
  await run('vercel', planned + 30 * minute);
  assert.equal(sweep.mock.callCount(), 1);
});

test('a claim retry crossing an interval boundary cannot start stale work', async t => {
  const { at, run, db, sweep } = setup(t);
  at(planned + 30 * minute - 1);
  t.mock.method(db, 'commit').mock.mockImplementationOnce(async () => {
    at(planned + 30 * minute);
    throw Object.assign(Error('concurrent change'), { conflict: true });
  });
  await run('github');
  assert.equal(sweep.mock.callCount(), 0);
  await run('vercel', planned + 30 * minute);
  assert.equal(sweep.mock.callCount(), 1);
});

test('prior warning surfaces once while a delayed backup defers to the next primary', async t => {
  const { run, at, sweep } = setup(t);
  sweep.mock.mockImplementationOnce(async () => warning);
  await run('vercel');
  at(planned + 31 * minute);
  assert.deepEqual(await run('github'), warning);
  assert.deepEqual(await run('github'), ok);
  assert.equal(sweep.mock.callCount(), 1);
  assert.deepEqual(await run('vercel', planned + 30 * minute), ok);
});

test('when both clocks are eligible, competing workers and immediate send share one claim', async t => {
  const { db, at, purge } = setup(t);
  const { id, path } = await dueDelivery(db);
  at(planned + 25 * minute);
  let entered, release;
  const started = new Promise(resolve => { entered = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  const send = t.mock.fn(async () => { entered(); await blocked; return true; });
  const mail = queue(db, send);
  const sweep = t.mock.method(mail, 'sweep');
  const process = source => runQueue(db, mail, { purge }, source, planned);
  const workers = Promise.all(Array.from({ length: 24 }, (_, i) => process(i % 2 ? 'vercel' : 'github')));
  await started;
  await Promise.all([mail.attempt(path), process('manual'), process('github'), process('vercel')]);
  release();
  await workers;
  assert.equal(send.mock.callCount(), 1);
  assert.equal(sweep.mock.callCount(), 1);
  assert.equal((await db.read('tickets/' + id)).data.emailStatus, 'sent');
  assert.equal((await db.query('deliveries')).length, 0);
});

for (const persisted of [true, false]) {
  test('provider accepted, then database interrupted ' + (persisted ? 'after' : 'before') + ' commit', async t => {
    const { db, at, purge } = setup(t);
    const { id, path } = await dueDelivery(db);
    const send = t.mock.fn(async () => true);
    const mail = queue(db, send);
    const commit = db.commit;
    let interrupted = false;
    db.commit = async changes => {
      if (!interrupted && changes.some(change => change.path === path && change.data === null)) {
        interrupted = true;
        if (persisted) await commit(changes);
        throw Error('connection lost');
      }
      await commit(changes);
    };
    await assert.rejects(runQueue(db, mail, { purge }, 'vercel', planned), /interrupted/);
    at(planned + 25 * minute);
    await runQueue(db, mail, { purge }, 'github');
    at(planned + 30 * minute);
    await runQueue(db, mail, { purge }, 'vercel', planned + 30 * minute);
    await mail.attempt(path);
    assert.equal(send.mock.callCount(), 1);
    assert.equal((await db.read('tickets/' + id)).data.emailStatus, persisted ? 'sent' : 'uncertain');
    assert.equal(!!(await db.read('stats/mailIssue')).data, !persisted);
    assert.equal((await db.query('deliveries')).length, 0);
  });
}
