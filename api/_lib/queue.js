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
    function targets() {
      // A mismatched copy cannot claim the original event or update its records.
      if (path !== 'deliveries/' + id + '-' + event || !/^[\w-]+$/.test(event) ||
        !(partnership ? /^FP-[A-F0-9]{16}$/ : /^RL-[A-F0-9]{16}$/).test(id)) return [];
      return Promise.all(partnership ? [db.read(eventPath)] : [db.read(eventPath), db.read(ticketPath)]);
    }
    function pending([entry, ticket]) {
      if (entry?.data?.emailStatus !== 'queued') return false;
      if (partnership) return entry.data.id === id && entry.data.expires > Date.now();
      return ticket.data?.id === id && entry.data.kind === (confirmation ? 'created' : 'reply') &&
        (!confirmation || ticket.data.emailStatus === 'queued');
    }
    let status = 'uncertain';
    if (!claimed.abandoned) {
      const refs = await targets();
      if (pending(refs)) {
        const [entry, ticket] = refs;
        let mail;
        if (partnership) {
          mail = { to: from, id, kind: 'partnership' };
          // Label only the reserved release check. Never forward the contact field.
          if (entry.data.method === 'email' &&
            entry.data.contact?.toLowerCase() === 'partnership-check@renderlogic.invalid')
            mail.synthetic = true;
        } else {
          mail = { to: ticket.data.email, id, kind: confirmation ? 'confirmation' : 'reply' };
          if (!confirmation) mail.body = entry.data.body;
          // Wording only. A film or finishing brief is never described as a support ticket.
          if (['film', 'vfx'].includes(ticket.data.category)) mail.category = ticket.data.category;
        }
        try {
          if (await send(config, mail)) status = 'sent';
        } catch (error) {
          status = error.uncertain ? 'uncertain' : error.retryable && attempts < 5 ? 'queued' : 'failed';
        }
      }
    }
    return retry(async () => {
      const row = await db.read(path);
      if (!row.data?.sending || row.data.attempts !== attempts || row.data.due !== claimed.due) return status;
      // A target can disappear or be finalized while the provider request is in flight.
      // Retire inconsistent jobs atomically and surface a private warning instead of replaying them.
      const refs = await targets();
      const result = pending(refs) ? status : 'uncertain';
      if (result === 'queued') {
        row.data.sending = false;
        row.data.due = Date.now() + 60000 * 2 ** attempts;
        await db.commit([row]);
      } else {
        const changes = [{ ...row, data: null }];
        for (const u of confirmation ? refs : refs.slice(0, 1)) {
          if (u.data?.emailStatus !== 'queued') continue;
          u.data.emailStatus = result;
          changes.push(u);
        }
        // The ticket's own status only describes the first confirmation. Mark a reply that may not have
        // arrived, until a later reply is accepted. The mark is that reply's time and nothing else.
        const [entry, ticket] = refs;
        if (!partnership && !confirmation && entry?.data && ticket?.data?.id === id) {
          const at = entry.data.createdAt || new Date().toISOString();
          const { replyIssueAt: marked = '', ...rest } = ticket.data;
          if (['failed', 'uncertain'].includes(entry.data.emailStatus) && at > marked)
            changes.push({ ...ticket, data: { ...rest, replyIssueAt: at } });
          else if (entry.data.emailStatus === 'sent' && marked && at > marked)
            changes.push({ ...ticket, data: rest });
        }
        if (result === 'uncertain' || result === 'failed') {
          // A private, payload-free marker survives removal of the delivery job.
          const issue = await db.read('stats/mailIssue');
          issue.data = { at: Date.now() };
          changes.push(issue);
        }
        await db.commit(changes);
      }
      return result;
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
    const [run, issue, jobs, gate] = await Promise.all([
      db.read('stats/queue'), db.read('stats/mailIssue'),
      db.query('deliveries', { by: 'due', ascending: true, limit: 101 }),
      db.read('stats/queueGate'),
    ]);
    const now = Date.now();
    const lastRun = run.data?.at ?? null;
    const oldest = jobs.length ? Math.min(...jobs.map(({ data }) => data.queuedAt ?? data.due)) : null;
    return {
      lastSource: gate.data?.source || null, lastRun, stale: !lastRun || now - lastRun > 90 * 60000,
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
