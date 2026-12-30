'use strict';
const { fail, filmSources } = require('./common');

const day = 86400000;
const offset = 330 * 60000;
const dateIST = ms => new Date(ms + offset).toISOString().slice(0, 10);
const routes = ['brand-films', 'editing', 'finishing', 'achu-commercials', 'achu-portfolio'];
const channels = [...filmSources, ...routes];
const campaigns = [...routes, 'brand_films', 'film_making', 'post_production', 'film_partnerships'];
const service = item => ['film', 'vfx'].includes(item.category);
const synthetic = item => item.contact?.toLowerCase() === 'partnership-check@renderlogic.invalid';
const partnerStages = ['new', 'qualified', 'scheduled', 'held', 'reviewed', 'proposal', 'diligence', 'agreed', 'signed', 'funded', 'closed'];
const expiryNotice = 14 * day;
const serviceStages = ['new', 'qualified', 'scheduled', 'held', 'brief', 'proposal', 'signed', 'paid', 'closed'];
const stageList = item => service(item) ? serviceStages : partnerStages;

// Attribution is optional, never accepted as proof of qualification and never part of the retry key.
function attribution(input, body) {
  if (!service(input)) return {};
  const source = channels.includes(body.source) ? body.source : 'unknown';
  return {
    source, websiteSource: source,
    campaign: campaigns.includes(body.campaign) ? body.campaign : 'unknown',
    stage: 'new',
  };
}

function checkDate(value) {
  return typeof value === 'string' && /^20\d\d-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
}

// Used by both existing admin PATCH routes. Never accept client-supplied status history,
// dates of completion, contact changes or arbitrary notes through this interface.
function setOutcome(item, values, at) {
  const reject = () => fail(400, 'Check the stage, source, anonymous ID and follow-up details.');
  if (!values || typeof values !== 'object' || Array.isArray(values) ||
      Object.keys(values).some(k => !['source', 'stage', 'owner', 'action', 'due', 'alias', 'confirmed', 'evidence'].includes(k)))
    reject();
  const { stage, source, owner, action, due, alias, confirmed = false } = values;
  if (!stageList(item).includes(stage) ||
      !(service(item) ? channels : filmSources).includes(source) ||
      !['', 'achu', 'duet', 'dots'].includes(owner) ||
      !['', 'verify', 'respond', 'approve', 'brief', 'meet', 'review', 'proposal', 'check'].includes(action) ||
      (due !== '' && !checkDate(due)) ||
      (Boolean(action) !== Boolean(due)) || (action && !owner) ||
      typeof alias !== 'string' || (alias && !/^[SIP]-(?:D\d{2,3}-\d{2,3}|\d{3,5})$/.test(alias)) ||
      typeof confirmed !== 'boolean') reject();
  if (stage !== item.stage && ['signed', 'funded', 'paid'].includes(stage) && !confirmed)
    fail(400, 'Owner confirmation is required to record this outcome.');
  // Only staff can record evidence levels. Never store amounts, private notes or a client-supplied score.
  const evidence = values.evidence === undefined ? item.evidence : values.evidence;
  if (evidence !== undefined && (typeof evidence !== 'string' || !/^[012]{6}$/.test(evidence))) reject();
  const followUp = { owner, action, due, alias };
  if (evidence === item.evidence && stage === (item.stage || 'new') && source === (item.source || 'unknown') &&
      Object.entries(followUp).every(([k, v]) => v === (item.followUp?.[k] || '')))
    fail(400, 'No changes to save.');
  const resetExpiry = item.stage !== stage || item.source !== source;
  if (item.stage !== stage && stage !== 'new') item[stage + 'At'] ??= at;
  item.stage = stage;
  item.source = source;
  item.followUp = followUp;
  if (evidence !== item.evidence) {
    item.evidence = evidence;
    item.assessedAt = at;
  }
  return resetExpiry;
}

// Only the minimum fields needed for private review. Never serve contacts, text,
// financial amounts, database versions, consent details, message history or hashes here.
function project(item, now) {
  const { id, createdAt, updatedAt, source = 'unknown', campaign = 'unknown', stage = 'new',
    category = 'partnership', followUp = {}, emailStatus, replyIssueAt, websiteSource } = item;
  const { alias = '', owner = '', action = '', due = '' } = followUp;
  const milestones = { new: createdAt };
  for (const key of stageList(item)) {
    if (key !== 'new' && item[key + 'At']) milestones[key] = item[key + 'At'];
  }
  const active = !['closed', 'paid', 'funded'].includes(stage) &&
    !(stage === 'new' && ['resolved', 'closed'].includes(item.status));
  const flags = [];
  if (due && due < dateIST(now) && active) flags.push('overdue');
  if (active && !due) flags.push('unplanned');
  if (active && stage === 'new' && (!item.status || item.status === 'open') &&
      !item.lastReplyAt && !action && now - Date.parse(createdAt) > day) flags.push('unreviewed');
  // The first confirmation, or any later reply that hasn't been followed by one that went through.
  if (['uncertain', 'failed'].includes(emailStatus) || replyIssueAt) flags.push('delivery');
  // Retention is unchanged. This only warns the owner to note a contact-free outcome first,
  // and it is not one of the causes that dailyReview counts.
  if (item.expires && stage !== 'closed' && item.expires - now < expiryNotice) flags.push('expiring');
  return { id, category, source, websiteSource, campaign, stage, updatedAt, alias, owner, action,
    due, milestones, flags, evidence: item.evidence, assessedAt: item.assessedAt,
    ...(item.expires ? { expiresOn: dateIST(item.expires) } : {}) };
}

async function outcomes(db, limit = 1000) {
  const [tickets, partners] = await Promise.all([
    db.query('tickets', { by: 'updatedAt', limit: limit + 1 }),
    db.query('partnerships', { by: 'expires', limit: limit + 1 }),
  ]);
  const now = Date.now();
  const rows = [
    ...tickets.slice(0, limit).filter(r => service(r.data)),
    ...partners.slice(0, limit).filter(r => r.data.expires > now && !synthetic(r.data)),
  ].map(r => project(r.data, now)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const aliases = new Map();
  for (const row of rows) {
    if (row.alias) aliases.set(row.alias, (aliases.get(row.alias) || 0) + 1);
  }
  for (const row of rows) if (aliases.get(row.alias) > 1) row.flags.push('duplicate');
  return { rows, today: dateIST(now), partial: tickets.length > limit || partners.length > limit };
}

// A capped, once-per-IST-day scan for the existing delivery workflow. Save only
// totals. If the sample is incomplete, explicitly request review instead of an all-clear.
async function dailyReview(db) {
  try {
    const { rows, partial } = await outcomes(db, 250);
    const count = flag => rows.filter(row => row.flags.includes(flag)).length;
    const duplicates = new Set(rows.filter(row => row.flags.includes('duplicate')).map(row => row.alias));
    const overdue = count('overdue');
    const unreviewed = count('unreviewed');
    return {
      result: partial ? 'partial' : 'complete', overdue, unreviewed, duplicates: duplicates.size,
      attention: Boolean(partial || overdue || unreviewed || duplicates.size),
    };
  } catch {
    return { result: 'unavailable', attention: true };
  }
}

module.exports = { attribution, setOutcome, outcomes, service, synthetic, dailyReview, dateIST };
