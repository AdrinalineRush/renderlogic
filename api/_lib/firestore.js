'use strict';
// Only the production deployment can exchange a Vercel identity. No service key is packaged.
const project = 'renderlogic-support-97dd73';
const audience =
  '//iam.googleapis.com/projects/1015120270642/locations/global/workloadIdentityPools/rl-support/providers/vercel';
const account = 'ticket-api@' + project + '.iam.gserviceaccount.com';
const root = 'projects/' + project + '/databases/(default)/documents';
let cached, pending;
async function oauth(url, data, bearer) {
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}),
    },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(7000),
    redirect: 'error',
  });
  if (!r.ok) throw Error('Identity exchange failed at ' + new URL(url).host + ' (' + r.status + ')');
  return r.json();
}
async function exchange() {
  const context = globalThis[Symbol.for('@vercel/request-context')]?.get?.();
  const subjectToken = context?.headers?.['x-vercel-oidc-token'] ?? process.env.VERCEL_OIDC_TOKEN;
  if (!subjectToken) throw Error('Production identity unavailable');
  const sts = await oauth('https://sts.googleapis.com/v1/token', {
    audience,
    grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
    requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt',
    subjectToken,
  });
  const { accessToken, expireTime } = await oauth(
    'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/' +
      account +
      ':generateAccessToken',
    { scope: ['https://www.googleapis.com/auth/datastore'], lifetime: '900s' },
    sts.access_token,
  );
  if (!accessToken) throw Error('Missing access token');
  cached = { token: accessToken, expires: Date.parse(expireTime) };
  return accessToken;
}
function access() {
  if (cached?.expires > Date.now() + 60000) return cached.token;
  return (pending ??= exchange().finally(() => {
    pending = null;
  }));
}
async function api(suffix, body) {
  const r = await fetch('https://firestore.googleapis.com/v1/' + root + suffix, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + (await access()), 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(8500),
    redirect: 'error',
    cache: 'no-store',
  });
  if (!r.ok) {
    if (r.status === 404 && !body) return null;
    const reason = (await r.json().catch(() => null))?.error?.status;
    const err = Error('Database request failed (' + r.status + ')');
    err.conflict = ['ABORTED', 'FAILED_PRECONDITION', 'ALREADY_EXISTS', 'NOT_FOUND'].includes(reason);
    throw err;
  }
  return r.json();
}
function snapshot(doc) {
  return {
    path: doc.name.slice(root.length + 1),
    version: doc.updateTime,
    data: JSON.parse(doc.fields.json.stringValue),
  };
}
async function read(path) {
  const doc = await api('/' + path);
  return doc ? snapshot(doc) : { path, version: null, data: null };
}
// Whole-document compare-and-swap. Email jobs and ticket changes share one atomic commit.
async function commit(changes) {
  if (!changes.length) return;
  const writes = changes.map(({ path, data, version }) => {
    const name = root + '/' + path;
    const currentDocument = version ? { updateTime: version } : { exists: false };
    if (data === null) return { delete: name, currentDocument };
    const fields = { json: { stringValue: JSON.stringify(data) } };
    if (path.startsWith('tickets/') && data.updatedAt) {
      fields.updatedAt = { stringValue: data.updatedAt };
      fields.statusOrder = { stringValue: data.status + ':' + data.updatedAt };
    }
    for (const key of ['due', 'expires'])
      if (data[key] != null) fields[key] = { integerValue: String(data[key]) };
    return { update: { name, fields }, currentDocument };
  });
  await api(':commit', { writes });
}
async function query(collection, { by, limit, offset, until, status, ascending } = {}) {
  const parts = collection.split('/'),
    collectionId = parts.pop();
  const q = { from: [{ collectionId }], limit, offset };
  if (by)
    q.orderBy = [{ field: { fieldPath: by }, direction: until != null || ascending ? 'ASCENDING' : 'DESCENDING' }];
  if (until != null)
    q.where = {
      fieldFilter: {
        field: { fieldPath: by },
        op: 'LESS_THAN_OR_EQUAL',
        value: { integerValue: String(until) },
      },
    };
  if (status) {
    q.startAt = { values: [{ stringValue: status + ':~' }], before: true };
    q.endAt = { values: [{ stringValue: status + ':' }], before: false };
  }
  const rows = await api((parts.length ? '/' + parts.join('/') : '') + ':runQuery', {
    structuredQuery: q,
  });
  return rows.filter((r) => r.document).map((r) => snapshot(r.document));
}
module.exports = { read, query, commit };
