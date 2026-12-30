'use strict';
const { service } = require('../api/_lib/service');
const { digest, random } = require('../api/_lib/common');
const adminKey = random(),
  cronKey = random();
function memory() {
  const rows = new Map();
  let version = 0;
  async function read(path) {
    return structuredClone(rows.get(path) || { path, data: null, version: null });
  }
  async function commit(changes) {
    for (const row of changes) {
      if ((rows.get(row.path)?.version ?? null) !== row.version)
        throw Object.assign(Error('conflict'), { conflict: true });
    }
    for (const row of changes) {
      if (row.data === null) rows.delete(row.path);
      else rows.set(row.path, structuredClone({ ...row, version: String(++version) }));
    }
  }
  async function query(collection, { by, status, until, offset = 0, limit, ascending } = {}) {
    const list = [...rows.values()].filter(
      ({ path, data }) =>
        path.slice(0, path.lastIndexOf('/')) === collection &&
        (!status || data.status === status) &&
        (until == null || data[by] <= until),
    );
    const field = by === 'statusOrder' ? 'updatedAt' : by;
    if (field)
      list.sort((a, b) =>
        until != null || ascending
          ? a.data[field] - b.data[field]
          : typeof a.data[field] === 'number'
            ? b.data[field] - a.data[field] || b.path.localeCompare(a.path)
            : b.data[field].localeCompare(a.data[field]) || b.path.localeCompare(a.path),
      );
    return structuredClone(list.slice(offset, limit == null ? undefined : offset + limit));
  }
  return { read, commit, query };
}
function createService({ configured = false, send, key = adminKey } = {}) {
  const db = memory(),
    mail = [];
  db.commit([
    { path: 'config/auth', version: null, data: { adminHash: digest(key), cronHash: digest(cronKey) } },
  ]);
  if (configured)
    db.commit([{ path: 'config/mail', version: null, data: { region: 'in', token: 'mock-only' } }]);
  const handle = service(db, async (config, message) => {
    mail.push(message);
    return send ? send(config, message) : true;
  });
  const request = (method, path, { headers, body } = {}) =>
    handle(method, path, {
      headers: {
        host: 'www.renderlogic.in',
        origin: 'https://www.renderlogic.in',
        'content-type': 'application/json',
        'x-vercel-forwarded-for': '192.0.2.12',
        ...(path === '/queue' ? { 'x-rl-queue-trigger': 'workflow_dispatch' } : {}),
        ...headers,
      },
      body,
    });
  return { request, mail, db };
}
module.exports = { createService, memory, adminKey, cronKey };
