'use strict';
const { digest, random, equal, fail, retry, create, counter } = require('./common');
const { tickets } = require('./tickets');
const { partnerships } = require('./partnerships');
const { filmReport } = require('./film-metrics');
const { queue } = require('./queue');
const { runQueue } = require('./queue-run');
const { outcomes } = require('./outcomes');

const cookieName = '__Host-rl-support';
const lifetime = 8 * 60 * 60;
const cookie = (value) =>
  cookieName +
  '=' +
  value +
  '; Max-Age=' +
  (value ? lifetime : 0) +
  '; Path=/; HttpOnly; Secure; SameSite=Strict';

function service(db, send) {
  const mail = queue(db, send);
  const inbox = tickets(db, mail);
  const leads = partnerships(db, mail);

  async function login(key, ip) {
    const auth = await db.read('config/auth');
    if (!auth.data?.adminHash) fail(503, 'Support access is unavailable.');
    const token = random(),
      csrfToken = random();
    const valid = typeof key === 'string' && equal(digest(key), auth.data.adminHash);
    await retry(async () => {
      const attempts = await counter(db, 'login:' + ip, 12, 900000);
      const changes = [attempts];
      if (valid)
        changes.push(
          create('sessions/' + digest(token), { csrfToken, expires: Date.now() + lifetime * 1000 }),
        );
      await db.commit(changes);
    });
    if (!valid) fail(401, 'Check your admin key and try again.');
    return { headers: { 'set-cookie': cookie(token) }, body: { authenticated: true, csrfToken } };
  }
  async function authenticate(headers) {
    const value = (headers.cookie || '')
      .split(';')
      .map((s) => s.trim())
      .find((c) => c.startsWith(cookieName + '='));
    const token = value?.slice(cookieName.length + 1);
    if (!token || !/^[\w-]{43}$/.test(token)) return;
    const row = await db.read('sessions/' + digest(token));
    if (row.data?.expires > Date.now()) return row;
  }

  async function route(method, path, params, headers, raw) {
    const ip = String(headers['x-vercel-forwarded-for'] || headers['x-real-ip'] || 'unknown')
      .split(',')[0]
      .trim();
    if (path === '/queue' && method === 'POST') {
      const bearer = headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
      if (!bearer || !equal(digest(bearer), (await db.read('config/auth')).data?.cronHash))
        fail(401, 'Unauthorized.');
      const source = headers['x-rl-queue-trigger'] === 'workflow_dispatch' ? 'manual' : 'github';
      const result = await runQueue(db, mail, leads, source);
      return { body: result };
    }
    const host = headers.host;
    if (
      !['www.renderlogic.in', 'renderlogic.in'].includes(host) ||
      ((headers.origin || method !== 'GET') && headers.origin !== 'https://' + host)
    )
      fail(403, 'Use the RenderLogic website to submit your request.');
    if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(method)) fail(405, 'Method not allowed.');
    let body = raw;
    if (method === 'POST' || method === 'PATCH') {
      if (!/^application\/json(?:\s*;|$)/i.test(headers['content-type'] || ''))
        fail(415, 'Expected JSON.');
      if (
        Number(headers['content-length']) > 32768 ||
        Buffer.byteLength(typeof raw === 'string' ? raw : JSON.stringify(raw ?? {})) > 32768
      )
        fail(413, 'Request too large.');
      if (typeof raw === 'string') {
        try {
          body = JSON.parse(raw);
        } catch {
          fail(400, 'Invalid JSON.');
        }
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Invalid request.');
    }
    if (path === '/partnerships' && method === 'POST') return leads.submit(body, ip);
    if (path === '/tickets' && method === 'POST') return inbox.submit(body, ip);
    if (path === '/session' && method === 'POST') return login(body.key, ip);
    const session = await authenticate(headers);
    if (path === '/session' && method === 'GET')
      return {
        body: session
          ? { authenticated: true, csrfToken: session.data.csrfToken }
          : { authenticated: false },
      };
    if (!session) fail(401, 'Sign in to the support dashboard.');
    if (method !== 'GET' && !equal(headers['x-csrf-token'], session.data.csrfToken))
      fail(403, 'Refresh the dashboard and try again.');
    if (path === '/session' && method === 'DELETE') {
      await db.commit([{ ...session, data: null }]);
      return { body: { authenticated: false }, headers: { 'set-cookie': cookie('') } };
    }
    if (path === '/admin/outcomes' && method === 'GET') return { body: await outcomes(db) };
    if (path === '/admin/queue-health' && method === 'GET') return { body: await mail.health() };
    if (path === '/admin/mail' && method === 'GET') return { body: await mail.settings() };
    if (path === '/admin/mail' && method === 'POST') return { body: await mail.configure(body, ip) };
    if (path === '/admin/film-metrics' && method === 'GET') return { body: await filmReport(db) };
    if (path === '/admin/partnerships' && method === 'GET') return { body: await leads.list() };
    if (path === '/admin/partnerships' && method === 'POST') return leads.submit(body, ip, true);
    const lead = path.match(/^\/admin\/partnerships\/(FP-[A-F0-9]{16})$/)?.[1];
    if (lead && method === 'PATCH') return { body: await leads.update(lead, body) };
    if (lead && method === 'DELETE')
      return { body: await leads.remove(lead, params.get('updatedAt')) };
    if (path === '/admin/tickets' && method === 'GET') return { body: await inbox.list(params) };
    const id = path.match(/^\/admin\/tickets\/(RL-[A-F0-9]{16})$/)?.[1];
    if (id && method === 'GET') return { body: await inbox.detail(id) };
    if (id && method === 'PATCH') return { body: await inbox.update(id, body) };
    fail(404, 'Support route not found.');
  }
  return async (method, path, { headers = {}, body } = {}) => {
    const base = {
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex, nofollow',
      'referrer-policy': 'no-referrer',
    };
    try {
      const [pathname, search] = path.split('?');
      const result = await route(method, pathname, new URLSearchParams(search), headers, body);
      return {
        status: result.status || 200,
        headers: { ...base, ...result.headers },
        body: result.body,
      };
    } catch (e) {
      const known = e.status >= 400 && e.status <= 599;
      return {
        status: known ? e.status : e.conflict ? 409 : 503,
        headers: base,
        body: {
          error: known
            ? e.message
            : e.conflict
              ? 'Changes detected. Refresh and try again.'
              : 'The support service is temporarily unavailable. Please retry.',
        },
      };
    }
  };
}
module.exports = { service };
