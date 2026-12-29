'use strict';
const {
  digest, fail, field, validateRequest, emailField, retry, create, counter, filmSources: sources,
} = require('./common');
const { job } = require('./queue');
const { setOutcome, synthetic } = require('./outcomes');

const retention = 90 * 24 * 60 * 60 * 1000;
const stages = ['new', 'qualified', 'scheduled', 'proposal', 'agreed', 'closed'];
const accepted = [
  'requestId', 'website', 'name', 'method', 'contact', 'location', 'background',
  'interest', 'role', 'time', 'privateBudget', 'consent', 'source',
];

function validate(b) {
  validateRequest(b);
  const { method, role, source = 'unknown', privateBudget = false, background = '', time = '' } = b;
  if (
    Object.keys(b).some((k) => !accepted.includes(k)) ||
    ('website' in b && b.website !== '') ||
    !['call', 'whatsapp', 'email'].includes(method) ||
    !['first', 'producer', 'finance', 'other'].includes(role) ||
    !sources.includes(source) ||
    typeof privateBudget !== 'boolean'
  )
    fail(400, 'Check the partnership enquiry fields.');
  if (b.consent !== true) fail(400, 'Consent is required to record a partnership enquiry.');
  const contact = method === 'email'
    ? emailField(b.contact)
    : field(b.contact, 8, 32).replace(/[ ()-]/g, '');
  if (method !== 'email' && !/^\+[1-9]\d{6,14}$/.test(contact))
    fail(400, 'Enter a phone number starting with + and the country code.');
  return {
    name: field(b.name, 2, 100),
    method,
    contact,
    location: field(b.location, 2, 100),
    background: field(background, 0, 150),
    interest: field(b.interest, 2, 300, true),
    role,
    time: field(time, 0, 100),
    privateBudget,
    consent: true,
    source,
  };
}

function visible({ hash, expires, ...lead }) {
  return lead;
}

function partnerships(db, mail) {
  async function submit(body, ip, manual = false) {
    // A service enquiry from a call or WhatsApp needs the same consent, deletion
    // controls and expiry as a direct partnership enquiry. It never sends mail.
    let input;
    if (manual && 'category' in body) {
      const { category, ...details } = body;
      if (!['film', 'vfx'].includes(category)) fail(400, 'Check the service.');
      input = { ...validate(details), category };
    } else input = validate(body);
    const key = (manual ? 'manual:' : 'form:') + body.requestId.toLowerCase();
    const id = 'FP-' + digest(key).slice(0, 16).toUpperCase();
    // An opt-out change after a lost response must not create a second enquiry.
    // A replay never overwrites the original record, including its attribution.
    const hash = digest(JSON.stringify(manual ? input : { ...input, source: undefined }));
    const path = 'partnerships/' + id;
    const notice = job(id, 'partnership');
    const saved = await retry(async () => {
      const old = await db.read(path);
      if (old.data) {
        if (old.data.hash !== hash || old.data.expires <= Date.now())
          fail(409, 'This reference was already used. Start a new enquiry.');
        return old.data;
      }
      const changes = manual
        ? [await counter(db, 'manual-partnership:' + ip, 40)]
        : await Promise.all([
            counter(db, 'partnership-ip:' + ip, 12),
            counter(db, 'partnership-contact:' + input.contact.toLowerCase(), 5),
          ]);
      const now = new Date(Date.now());
      changes.push(create(path, {
        ...input,
        id,
        hash,
        stage: 'new',
        websiteSource: manual ? null : input.source,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        qualifiedAt: null,
        scheduledAt: null,
        emailStatus: manual ? 'manual' : 'queued',
        expires: now.getTime() + retention,
      }));
      if (!manual) changes.push(notice);
      await db.commit(changes);
    });
    const emailStatus = saved ? saved.emailStatus : manual ? 'manual' : await mail.attempt(notice.path);
    return { status: saved ? 200 : 201, body: { id, emailStatus } };
  }

  async function list() {
    const rows = await db.query('partnerships');
    const now = Date.now();
    const leads = rows.filter(({ data }) => data.expires > now).map(({ data }) => visible(data));
    leads.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
    return { leads };
  }

  async function current(id, updatedAt) {
    if (typeof updatedAt !== 'string' || !updatedAt) fail(400, 'Specify the last update.');
    const row = await db.read('partnerships/' + id);
    if (!row.data || row.data.expires <= Date.now()) fail(404, 'Enquiry not found.');
    if (row.data.updatedAt !== updatedAt)
      fail(409, 'This enquiry changed. Review the latest version and try again.');
    return row;
  }

  async function update(id, b) {
    if ('outcome' in b) {
      if (Object.keys(b).some(k => !['outcome', 'updatedAt'].includes(k))) fail(400, 'Check the changes.');
      return retry(async () => {
        const row = await current(id, b.updatedAt);
        const lead = row.data;
        if (synthetic(lead)) fail(400, 'Test records cannot receive commercial outcomes.');
        const now = Math.max(Date.now(), Date.parse(lead.updatedAt) + 1);
        const at = new Date(now).toISOString();
        if (setOutcome(lead, b.outcome, at)) lead.expires = now + retention;
        lead.updatedAt = at;
        await db.commit([row]);
        return { lead: visible(lead) };
      });
    }
    if (
      Object.keys(b).some((k) => !['stage', 'source', 'updatedAt'].includes(k)) ||
      !('stage' in b || 'source' in b) ||
      ('stage' in b && !stages.includes(b.stage)) ||
      ('source' in b && !sources.includes(b.source))
    )
      fail(400, 'Check the enquiry changes.');
    return retry(async () => {
      const row = await current(id, b.updatedAt);
      const lead = row.data;
      const { stage = lead.stage, source = lead.source } = b;
      if (lead.category) fail(400, 'Use Outcomes for direct service enquiries.');
      if (lead.stage === stage && lead.source === source) return { lead: visible(lead) };
      const now = Math.max(Date.now(), Date.parse(lead.updatedAt) + 1);
      const stageChanged = lead.stage !== stage;
      lead.stage = stage;
      lead.source = source;
      lead.updatedAt = new Date(now).toISOString();
      lead.expires = now + retention;
      if (stageChanged && stage !== 'new') lead[stage + 'At'] ??= lead.updatedAt;
      await db.commit([row]);
      return { lead: visible(lead) };
    });
  }

  // The lead and any pending notice must disappear in one version-checked commit.
  async function erase(rows) {
    const queued = rows.filter(({ data }) => data.emailStatus === 'queued');
    const jobs = await Promise.all(queued.map(({ data }) => db.read(job(data.id, 'partnership').path)));
    const changes = [...rows, ...jobs.filter((row) => row.data)];
    await db.commit(changes.map((row) => ({ ...row, data: null })));
  }
  async function remove(id, updatedAt) {
    return retry(async () => {
      await erase([await current(id, updatedAt)]);
      return { deleted: true };
    });
  }
  async function purge() {
    await retry(async () => {
      const expired = await db.query('partnerships', { by: 'expires', until: Date.now(), limit: 100 });
      if (expired.length) await erase(expired);
    });
  }
  return { submit, list, update, remove, purge };
}
module.exports = { partnerships };
