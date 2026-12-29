'use strict';
const { digest, random, fail, field, validateRequest, emailField, retry, create, counter } = require('./common');
const { job } = require('./queue');
const { attribution, setOutcome, service } = require('./outcomes');
const statuses = ['open', 'in_progress', 'waiting', 'resolved', 'closed'];
const products = [
  'RL ShotOps',
  'HeyLipi',
  'RL Guides',
  'RL Studio AI',
  'RL Records',
  'RL Color Grade',
  'RL Unmix',
  'RL Upscale',
  'Other',
];
function validate(b) {
  validateRequest(b);
  const name = field(b.name, 2, 100),
    email = emailField(b.email);
  const { category, product = '' } = b;
  if (!['support', 'demo', 'film', 'vfx', 'development', 'general'].includes(category))
    fail(400, 'Select a request type.');
  const required = ['support', 'demo'].includes(category);
  if (product === '' ? required : (!required && category !== 'general') || !products.includes(product))
    fail(400, 'Check the product selection.');
  return {
    name,
    email,
    category,
    product,
    subject: field(b.subject, 3, 150),
    message: field(b.message, 10, 5000, true),
  };
}
async function counts(db) {
  const row = await db.read('stats/tickets');
  row.data ??= Object.fromEntries(statuses.map((s) => [s, 0]));
  return row;
}
function tickets(db, mail) {
  async function submit(body, ip) {
    const input = validate(body);
    const id = 'RL-' + digest(body.requestId.toLowerCase()).slice(0, 16).toUpperCase();
    const hash = digest(JSON.stringify(input));
    const path = 'tickets/' + id;
    const saved = await retry(async () => {
      const old = await db.read(path);
      if (old.data) {
        if (old.data.hash !== hash) fail(409, 'This request was already used with different details.');
        return old.data;
      }
      const [source, recipient, stats] = await Promise.all([
        counter(db, 'ip:' + ip, 12),
        counter(db, 'to:' + input.email.toLowerCase(), 5),
        counts(db),
      ]);
      const now = new Date().toISOString();
      stats.data.open++;
      const ticket = {
        ...input,
        ...attribution(input, body),
        id,
        hash,
        status: 'open',
        priority: 'normal',
        createdAt: now,
        updatedAt: now,
        emailStatus: 'queued',
      };
      await db.commit([
        source,
        recipient,
        stats,
        create(path, ticket),
        create(path + '/history/created', { kind: 'created', createdAt: now, emailStatus: 'queued' }),
        job(id, 'created'),
      ]);
      return null;
    });
    const emailStatus = saved ? saved.emailStatus : await mail.attempt(job(id, 'created').path);
    return { status: saved ? 200 : 201, body: { id, emailStatus } };
  }
  async function list(params) {
    const status = params.get('status') || '',
      q = (params.get('q') || '').trim().toLowerCase();
    const limit = Number(params.get('limit') || 30),
      offset = Number(params.get('offset') || 0);
    if (
      (status && !statuses.includes(status)) ||
      q.length > 100 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isInteger(offset) ||
      offset < 0 ||
      offset > 1000000
    )
      fail(400, 'Check the filter or page.');
    const [stats, rows] = await Promise.all([
      counts(db),
      db.query('tickets', {
        by: status ? 'statusOrder' : 'updatedAt',
        status,
        ...(q ? {} : { limit, offset }),
      }),
    ]);
    const summary = rows.map(({ data: { message, hash, ...item } }) => item);
    const matched = q
      ? summary.filter((t) =>
          [t.id, t.email, t.subject, t.name, t.product, t.category, t.followUp?.alias || ''].some((v) =>
            v.toLowerCase().includes(q),
          ),
        )
      : summary;
    const total = q
      ? matched.length
      : status
        ? stats.data[status]
        : Object.values(stats.data).reduce((a, b) => a + b, 0);
    return { counts: stats.data, total, tickets: q ? matched.slice(offset, offset + limit) : matched };
  }
  async function detail(id) {
    const path = 'tickets/' + id;
    const [row, events] = await Promise.all([db.read(path), db.query(path + '/history')]);
    if (!row.data) fail(404, 'Ticket not found.');
    const { hash, ...ticket } = row.data;
    return {
      ticket,
      events: events.map((e) => e.data).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    };
  }
  async function update(id, b) {
    const path = 'tickets/' + id;
    const fields = Object.keys(b).filter((k) => k !== 'updatedAt');
    if (
      !fields.length ||
      fields.some((k) => !['note', 'reply', 'priority', 'status', 'outcome'].includes(k)) ||
      (fields.length > 1 && fields.some((k) => ['note', 'reply', 'outcome'].includes(k)))
    )
      fail(400, 'Check the ticket changes.');
    const eventId = random();
    const delivery = await retry(async () => {
      const row = await db.read(path),
        ticket = row.data;
      if (!ticket) fail(404, 'Ticket not found.');
      if (ticket.updatedAt !== b.updatedAt)
        fail(409, 'Ticket changed. Review the latest version and try again.');
      const createdAt = new Date(Math.max(Date.now(), Date.parse(ticket.updatedAt) + 1)).toISOString();
      const changes = [row],
        event = { createdAt };
      let send;
      if ('outcome' in b) {
        if (!service(ticket)) fail(400, 'Only film and finishing enquiries support this change.');
        setOutcome(ticket, b.outcome, createdAt);
        event.kind = 'change';
        event.body = 'Private follow-up updated. Commercial stage · ' + ticket.stage + '.';
      } else if ('note' in b || 'reply' in b) {
        event.kind = 'note' in b ? 'note' : 'reply';
        event.body = field(b[event.kind], 1, 4000, true);
        if (event.kind === 'reply') {
          if (service(ticket)) ticket.lastReplyAt = createdAt;
          event.emailStatus = 'queued';
          send = job(id, eventId);
          changes.push(send);
        }
      } else {
        const lines = [];
        if ('status' in b && b.status !== ticket.status) {
          if (!statuses.includes(b.status)) fail(400, 'Invalid status.');
          const stats = await counts(db);
          stats.data[ticket.status]--;
          stats.data[b.status]++;
          changes.push(stats);
          lines.push(
            'Status changed from ' +
              ticket.status.replace('_', ' ') +
              ' to ' +
              b.status.replace('_', ' ') +
              '.',
          );
          ticket.status = b.status;
        }
        if ('priority' in b && b.priority !== ticket.priority) {
          if (!['low', 'normal', 'high', 'urgent'].includes(b.priority)) fail(400, 'Invalid priority.');
          lines.push('Priority changed from ' + ticket.priority + ' to ' + b.priority + '.');
          ticket.priority = b.priority;
        }
        if (!lines.length) fail(400, 'No changes to save.');
        event.kind = 'change';
        event.body = lines.join(' ');
      }
      ticket.updatedAt = createdAt;
      changes.push(create(path + '/history/' + eventId, event));
      await db.commit(changes);
      return send;
    });
    if (delivery) await mail.attempt(delivery.path);
    return detail(id);
  }
  return { submit, list, detail, update };
}
module.exports = { tickets };
