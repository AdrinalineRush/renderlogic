'use strict';
const { create, retry, fail, counter } = require('./common');
const { normalizeConfig } = require('./mail');
const from = 'contact@renderlogic.in';
function job(id, event) {
  return create('deliveries/' + id + '-' + event, { id, event, due: Date.now(), attempts: 0 });
}

function queue(db, send) {
  // The job is claimed before contacting Zoho. A process crash or an ambiguous response
  // requires manual review rather than automatically sending the same message twice.
  async function deliver(path, config) {
    if (!config) return 'queued';
    const claimed = await retry(async () => {
      const row = await db.read(path),
        task = row.data;
      if (!task || task.due > Date.now()) return;
      if (task.sending) return { ...task, abandoned: true };
      task.due = Date.now() + 120000;
      task.sending = true;
      task.attempts++;
      await db.commit([row]);
      return task;
    });
    if (!claimed) return 'queued';
    const { id, event, attempts } = claimed;
    const ticketPath = 'tickets/' + id;
    const eventPath = ticketPath + '/history/' + event;
    const confirmation = event === 'created';
    let status = 'uncertain';
    if (!claimed.abandoned) {
      const [ticket, entry] = await Promise.all([db.read(ticketPath), db.read(eventPath)]);
      if (!ticket.data || entry.data?.emailStatus !== 'queued') throw Error('Invalid delivery');
      const mail = { to: ticket.data.email, id, kind: confirmation ? 'confirmation' : 'reply' };
      if (!confirmation) mail.body = entry.data.body;
      try {
        if (await send(config, mail)) status = 'sent';
      } catch (error) {
        status = error.uncertain ? 'uncertain' : error.retryable && attempts < 5 ? 'queued' : 'failed';
      }
    }
    return retry(async () => {
      const row = await db.read(path);
      if (!row.data || row.data.attempts !== attempts) return status;
      if (status === 'queued') {
        row.data.sending = false;
        row.data.due = Date.now() + 60000 * 2 ** attempts;
        await db.commit([row]);
      } else {
        const changes = [{ ...row, data: null }];
        const updates = await Promise.all(
          (confirmation ? [eventPath, ticketPath] : [eventPath]).map((p) => db.read(p)),
        );
        for (const u of updates) {
          u.data.emailStatus = status;
          changes.push(u);
        }
        await db.commit(changes);
      }
      return status;
    });
  }
  async function attempt(path) {
    try {
      return await deliver(path, (await db.read('config/mail')).data);
    } catch {
      return 'queued';
    } // Submission is already durable. Scheduled processing will retry it.
  }
  async function drain(config) {
    if (!config) return;
    const due = await db.query('deliveries', { by: 'due', until: Date.now(), limit: 10 });
    const results = await Promise.allSettled(due.map((row) => deliver(row.path, config)));
    if (results.some((r) => r.status === 'rejected')) throw Error('Delivery processing interrupted');
  }
  async function settings() {
    const [cfg, queued] = await Promise.all([db.read('config/mail'), db.query('deliveries')]);
    return { configured: !!cfg.data, region: cfg.data?.region || 'in', from, queued: queued.length };
  }
  async function configure(body, ip) {
    let config;
    try {
      config = normalizeConfig(body);
    } catch {
      fail(400, 'Check the region and Send Mail Token.');
    }
    await retry(async () => db.commit([await counter(db, 'setup:' + ip, 6, 900000)]));
    const row = await db.read('config/mail');
    try {
      if (!(await send(config, { kind: 'test', to: from }))) throw Error();
    } catch {
      fail(422, 'Zoho did not confirm the test. Check the region, sender and token.');
    }
    await db.commit([{ ...row, data: config }]);
    await drain(config).catch(() => {});
    return settings();
  }
  async function sweep() {
    await drain((await db.read('config/mail')).data);
    for (const name of ['limits', 'sessions']) {
      const old = await db.query(name, { by: 'expires', until: Date.now(), limit: 200 });
      await db.commit(old.map((row) => ({ ...row, data: null })));
    }
    return { ok: true };
  }
  return { attempt, settings, configure, sweep };
}
module.exports = { queue, job };
