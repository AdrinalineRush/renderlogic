'use strict';
const { create, retry, fail, counter } = require('./common');
const { normalizeConfig } = require('./mail');
const { dailyReview, dateIST } = require('./outcomes');
const from = 'contact@renderlogic.in';
function job(id, event) {
  const now = Date.now();
  return create('deliveries/' + id + '-' + event, { id, event, due: now, queuedAt: now, attempts: 0 });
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
    const partnership = event === 'partnership';
    const ticketPath = 'tickets/' + id;
    const eventPath = partnership ? 'partnerships/' + id : ticketPath + '/history/' + event;
    const confirmation = event === 'created';
    let status = 'uncertain';
    if (!claimed.abandoned) {
      let mail;
      if (partnership) {
        const { data } = await db.read(eventPath);
        if (!data || data.expires <= Date.now() || data.emailStatus !== 'queued') return 'queued';
        mail = { to: from, id, kind: 'partnership' };
        // Label the reserved release-check address without forwarding any form value.
        // Normal validation, limits, storage, routing and delivery rules still apply.
        if (data.method === 'email' && data.contact.toLowerCase() === 'partnership-check@renderlogic.invalid')
          mail.synthetic = true;
      } else {
        const [ticket, entry] = await Promise.all([db.read(ticketPath), db.read(eventPath)]);
        if (!ticket.data || entry.data?.emailStatus !== 'queued') throw Error('Invalid delivery');
        mail = { to: ticket.data.email, id, kind: confirmation ? 'confirmation' : 'reply' };
        if (!confirmation) mail.body = entry.data.body;
        else if (ticket.data.category === 'film') mail.category = 'film';
      }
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
          if (partnership && !u.data) return status; // Deleted while the notice was in flight.
          u.data.emailStatus = status;
          changes.push(u);
        }
        if (status === 'uncertain' || status === 'failed') {
          // A private, payload-free marker survives removal of the delivery job.
          const issue = await db.read('stats/mailIssue');
          issue.data = { at: Date.now() };
          changes.push(issue);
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
  // Neither this view nor the cron response includes ticket or recipient information.
  async function health() {
    const [run, issue, jobs] = await Promise.all([
      db.read('stats/queue'), db.read('stats/mailIssue'),
      db.query('deliveries', { by: 'due', ascending: true, limit: 101 }),
    ]);
    const now = Date.now();
    const lastRun = run.data?.at ?? null;
    const oldest = jobs.length ? Math.min(...jobs.map(({ data }) => data.queuedAt ?? data.due)) : null;
    return {
      lastRun, stale: !lastRun || now - lastRun > 90 * 60000,
      lastIssue: issue.data?.at ?? null, review: run.data?.review ?? null,
      queued: jobs.length, partial: jobs.length > 100, oldest,
      stalled: oldest !== null && now - oldest > 60 * 60000,
    };
  }
  async function sweep() {
    await drain((await db.read('config/mail')).data);
    for (const name of ['limits', 'sessions', 'filmMetrics']) {
      const old = await db.query(name, { by: 'expires', until: Date.now(), limit: 200 });
      await db.commit(old.map((row) => ({ ...row, data: null })));
    }
    // Claim the calendar day by versioned write before reading either register.
    // Retrying the workflow never replays the daily scan or any notification.
    const { claimed, attention } = await retry(async () => {
      const [run, issue, jobs] = await Promise.all([
        db.read('stats/queue'), db.read('stats/mailIssue'),
        db.query('deliveries', { by: 'due', ascending: true, limit: 101 }),
      ]);
      const now = Date.now();
      const attention = Boolean(
        (issue.data && issue.version !== run.data?.issueVersion) ||
        jobs.some(({ data }) => now - (data.queuedAt ?? data.due) > 60 * 60000)
      );
      const today = dateIST(now);
      let review = run.data?.review;
      const claimed = review?.date === today ? null : today;
      const interrupted = !claimed && review.result === 'checking' && now - review.startedAt > 120000;
      if (claimed) review = { date: today, startedAt: now, result: 'checking' };
      if (interrupted) review = { date: today, result: 'unavailable', attention: true };
      run.data = { at: now, issueVersion: issue.version, review };
      await db.commit([run]);
      return { claimed, attention: attention || interrupted };
    });
    if (!claimed) return { ok: !attention, attention };
    const review = await dailyReview(db);
    return retry(async () => {
      const run = await db.read('stats/queue');
      if (run.data?.review?.date === claimed) {
        run.data.review = { date: claimed, ...review };
        await db.commit([run]);
      }
      const alert = attention || review.attention;
      return { ok: !alert, attention: alert };
    });
  }
  return { attempt, settings, configure, sweep, health };
}
module.exports = { queue, job };
