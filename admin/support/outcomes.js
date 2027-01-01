'use strict';

// Ordered Q2 grades: unknown, indirect, confirmed. Round only the final sum.
const criteria = [
  ['Current project intent', 25], ['Budget evidence', 20], ['Decision access', 20],
  ['Creative fit', 15], ['Live timing', 10], ['Introduction route', 10],
];
function priority(evidence) {
  if (typeof evidence !== 'string' || !/^[012]{6}$/.test(evidence)) return null;
  const points = criteria.map(([, weight], index) => weight * Number(evidence[index]) / 2);
  const raw = Math.floor(points.reduce((sum, n) => sum + n, 0));
  const verified = evidence[0] === '2' && evidence[1] !== '0' && evidence[2] === '2' && evidence[4] === '2';
  const score = verified ? raw : Math.min(raw, 84);
  const tier = score >= 85 ? 'Personal review' : score >= 70 ? 'Priority research' : score >= 50 ? 'Verify' : 'Park';
  return { score, tier, points, capped: raw > score };
}

// One private projection of existing records. No browser storage, third-party scripts
// or outgoing messages. The inbox owns authentication and clears this view on sign-out.
function createOutcomeReport({ byId, el, request, notice, canOpen, showPartners, afterSave }) {
  const dialog = byId('outcomes');
  const panel = byId('outcome-overview');
  const form = byId('outcome-editor');
  const control = name => form.elements.namedItem(name);
  const selector = name => byId('outcome-' + name);
  const sources = {
    unknown: 'Unknown', google: 'Google', bing: 'Bing', linkedin: 'LinkedIn', instagram: 'Instagram',
    referral: 'Referral', event: 'Industry event', whatsapp: 'WhatsApp', portfolio: 'Achu’s portfolio',
    studio: 'RenderLogic', justdial: 'Justdial', maps: 'Maps', other: 'Other',
  };
  const routes = {
    'brand-films': 'Brand films', editing: 'Editing', finishing: 'Finishing',
    'achu-commercials': 'Portfolio commercials', 'achu-portfolio': 'Portfolio work',
  };
  const allSources = { ...sources, ...routes };
  const types = { partnership: 'Partnership', film: 'Production or editing', vfx: 'Colour and VFX' };
  const common = { new: 'New enquiry', qualified: 'Qualified', scheduled: 'Meeting booked', held: 'Meeting held' };
  const partner = { ...common, reviewed: 'Project reviewed', proposal: 'Proposal in progress',
    diligence: 'In due diligence', agreed: 'Partnership agreed', signed: 'Commitment signed', funded: 'Funds received', closed: 'Closed' };
  const service = { ...common, brief: 'Usable brief received', proposal: 'Proposal sent',
    signed: 'Job signed', paid: 'Payment received', closed: 'Closed' };
  const warnings = { unplanned: 'No next step', overdue: 'Overdue', unreviewed: 'New over 24h',
    duplicate: 'Shared ID', delivery: 'Check delivery', expiring: 'Expires within 14 days' };
  const day = 86400000;
  const date = ms => new Date(ms).toISOString().slice(0, 10);
  const indiaDate = stamp => date(Date.parse(stamp) + 330 * 60000);
  let epoch = 0;
  let checks = 0;
  let rows = [];
  let today = '';
  let selected;
  let saving = false;
  let dirty = false;
  let partial = false;

  function fill(input, choices) {
    input.replaceChildren(...Object.entries(choices).map(([key, value]) => new Option(value, key)));
  }
  const grades = criteria.map(([title, weight]) => {
    const label = el('label', '', title + ' · ' + weight);
    const input = el('select');
    fill(input, { 0: 'Unknown', 1: 'Dated signal', 2: 'Confirmed' });
    label.append(input);
    byId('priority-fields').append(label);
    return input;
  });
  const evidence = () => grades.map(g => g.value).join('');
  function preview() {
    const result = priority(evidence());
    byId('priority-value').textContent = result.score + '/100 · ' + result.tier;
    byId('priority-explanation').textContent = 'Points · ' + result.points.join(' / ') +
      (result.capped ? ' · Capped at 84 until intent, decision access and timing are confirmed with budget evidence.' : '') +
      (selected?.assessedAt ? ' · Last saved ' + indiaDate(selected.assessedAt) : '');
  }
  for (const select of grades) select.onchange = preview;
  function reset() {
    epoch++;
    checks++;
    if (dialog.open) dialog.close();
    rows = [];
    selected = undefined;
    saving = dirty = partial = false;
    form.reset();
    byId('priority-details').open = false;
    byId('priority-value').textContent = byId('priority-explanation').textContent = '';
    form.hidden = panel.hidden = true;
    for (const key of ['health', 'issues', 'result', 'range', 'totals', 'rows', 'reference', 'history'])
      selector(key).replaceChildren();
    notice('delivery-health');
    selector('search').value = selector('filter').value = '';
  }
  async function check() {
    const current = ++checks;
    try {
      const health = await request('/admin/queue-health');
      if (checks !== current) return;
      const issues = [];
      if (health.stale) issues.push(health.lastRun ? 'Delivery check overdue' : 'Awaiting first delivery check');
      if (health.stalled) issues.push('Email delayed over an hour');
      if (health.lastIssue && Date.now() - health.lastIssue < day) issues.push('Recent delivery issue · check Zoho before resending');
      const audit = health.review;
      if (audit?.attention) issues.push('Review commercial enquiries in Outcomes');
      notice('delivery-health', issues.join(' · '), true);
      const time = stamp => new Date(stamp).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
      selector('health').textContent = [
        'Last queue check · ' + (health.lastRun ? time(health.lastRun) + ' IST' : 'unknown') +
          ({ vercel: ' · Vercel primary', github: ' · GitHub backup', standby: ' · Vercel (legacy)', manual: ' · Manual' }[health.lastSource] || ''),
        'Pending · ' + health.queued + (health.partial ? '+' : ''),
        health.lastIssue && 'Last delivery issue · ' + time(health.lastIssue) + ' IST',
        audit && 'Daily snapshot · ' + audit.date + ' · ' + audit.result,
        audit?.overdue != null && 'Overdue · ' + audit.overdue + ' · New over 24h · ' + audit.unreviewed + ' · Shared IDs · ' + audit.duplicates,
        ...issues,
      ].filter(Boolean).join('  /  ');
    } catch {
      if (checks !== current) return;
      notice('delivery-health', 'Email delivery status unavailable. Refresh to retry.', true);
      selector('health').textContent = 'Email delivery status unavailable.';
    }
  }

  function draw() {
    const kind = selector('kind').value;
    const source = selector('source').value;
    const campaign = selector('campaign').value;
    const startNow = Date.parse(today);
    const daysFromWednesday = (new Date(startNow).getUTCDay() + 4) % 7;
    const end = selector('period').value === 'fixed' ? startNow - (daysFromWednesday + 1) * day : startNow;
    const first = date(end - 6 * day);
    const prior = date(end - 13 * day);
    const last = date(end);
    // Group before applying channel filters so a shared ID cannot inflate two sources.
    const grouped = new Map();
    const matches = [];
    const flags = {};
    for (const row of rows) {
      if (kind === 'service' ? row.category === 'partnership' : row.category !== kind) continue;
      const id = row.alias || row.id;
      if (!grouped.has(id)) grouped.set(id, {});
      const events = grouped.get(id);
      for (const [key, stamp] of Object.entries(row.milestones)) {
        if (!events[key] || stamp < events[key].stamp)
          events[key] = { stamp, source: row.source, campaign: row.campaign };
      }
      if ((source && source !== row.source) || (campaign && campaign !== row.campaign)) continue;
      for (const tag of row.flags) flags[tag] = (flags[tag] || 0) + 1;
      const q = selector('search').value.trim().toUpperCase();
      const filter = selector('filter').value;
      if (q && !row.id.includes(q) && !row.alias.includes(q)) continue;
      if (filter === 'priority') {
        if (priority(row.evidence)?.score >= 85 && !['closed', 'paid', 'funded'].includes(row.stage)) matches.push(row);
      } else if (!filter || row.flags.includes(filter)) matches.push(row);
    }
    selector('range').textContent = first + ' – ' + last + (partial ? ' · incomplete coverage' : '');
    const stages = kind === 'partnership' ? partner : service;
    const table = Object.entries(stages).map(([key, label]) => {
      const totals = [0, 0];
      for (const events of grouped.values()) {
        const ev = events[key];
        if (!ev || (source && ev.source !== source) || (campaign && ev.campaign !== campaign)) continue;
        const when = indiaDate(ev.stamp);
        if (when >= prior && when <= last) totals[when >= first ? 0 : 1]++;
      }
      const tr = el('tr');
      const th = el('th', '', label);
      th.scope = 'row';
      tr.append(th, ...totals.map(count => el('td', '', partial ? '—' : count)));
      return tr;
    });
    selector('totals').replaceChildren(...table);
    selector('issues').textContent = Object.entries(warnings).map(([key, label]) => label + ' · ' + (flags[key] || 0)).join('   /   ');
    matches.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
    const buttons = matches.map(row => {
      const button = el('button');
      button.type = 'button';
      button.append(el('strong', '', [row.alias, row.id, stages[row.stage]].filter(Boolean).join(' · ')));
      const owner = control('owner').querySelector('[value="' + row.owner + '"]')?.textContent;
      const next = control('action').querySelector('[value="' + row.action + '"]')?.textContent;
      button.append(el('span', '', [types[row.category], allSources[row.source], owner, next, row.due].filter(Boolean).join(' · ')));
      const assessed = priority(row.evidence);
      if (assessed) button.append(el('span', '', assessed.score + '/100 · ' + assessed.tier +
        (row.assessedAt ? ' · ' + indiaDate(row.assessedAt) : '')));
      if (row.flags.length) button.append(el('small', '', row.flags.map(k => warnings[k]).join(' · ')));
      button.onclick = () => edit(row);
      return button;
    });
    selector('rows').replaceChildren(...(buttons.length ? buttons : [el('p', 'lead-caption', 'No matching enquiries.')]));
  }
  async function load(message = '') {
    const current = ++epoch;
    selected = undefined;
    dirty = false;
    panel.hidden = form.hidden = true;
    notice('outcome-result', 'Reading the private registers…');
    check();
    try {
      const result = await request('/admin/outcomes');
      if (epoch !== current) return;
      ({ rows, today, partial } = result);
      const campaigns = [...new Set(rows.map(row => row.campaign))];
      const prior = selector('campaign').value;
      fill(selector('campaign'), { '': 'All campaigns', ...Object.fromEntries(campaigns.map(k => [k, k])) });
      if (campaigns.includes(prior)) selector('campaign').value = prior;
      draw();
      panel.hidden = false;
      notice('outcome-result', partial ? 'Large register. Counts hidden because coverage is incomplete.' : message, partial);
      dialog.scrollTop = 0;
    } catch (error) {
      if (epoch === current) notice('outcome-result', [message, error.message].filter(Boolean).join(' '), true);
    }
  }
  function requireConfirmation() {
    const stage = control('stage').value;
    const needed = selected && selected.stage !== stage && ['signed', 'funded', 'paid'].includes(stage);
    selector('confirm').hidden = !needed;
    control('confirmed').required = Boolean(needed);
    control('confirmed').checked = false;
  }
  function edit(row) {
    selected = row;
    panel.hidden = true;
    form.hidden = false;
    notice('outcome-result');
    const stages = row.category === 'partnership' ? partner : service;
    fill(control('stage'), stages);
    fill(control('source'), row.category === 'partnership' ? sources : allSources);
    for (const key of ['stage', 'source', 'alias', 'owner', 'action', 'due']) control(key).value = row[key];
    byId('priority-details').open = false;
    grades.forEach((select, i) => { select.value = row.evidence?.[i] || '0'; });
    preview();
    if (!row.evidence) byId('priority-value').textContent = 'Unscored';
    requireConfirmation();
    selector('reference').textContent = types[row.category] + ' · ' + row.id;
    selector('history').textContent = ['Original source · ' + (allSources[row.websiteSource] || 'Unknown'),
      'Campaign · ' + row.campaign, ...Object.entries(row.milestones).map(([key, stamp]) =>
        stages[key] + ' · ' + indiaDate(stamp)),
      row.expiresOn && 'Deleted automatically · ' + row.expiresOn + ' unless the stage or source changes'].filter(Boolean).join('   /   ');
    dialog.scrollTop = 0;
    control('stage').focus({ preventScroll: true });
  }
  function mayLeave() {
    return !saving && (!dirty || confirm('Discard unsaved outcome changes?'));
  }
  function close(event) {
    event.preventDefault();
    if (mayLeave()) {
      reset();
      check();
    }
  }

  fill(selector('source'), { '': 'All sources', ...allSources });
  byId('open-outcomes').addEventListener('click', () => {
    if (!canOpen()) {
      notice('session-message', 'Finish or discard ticket changes before opening Outcomes.', true);
      return;
    }
    notice('session-message');
    selector('kind').value = showPartners() ? 'partnership' : 'service';
    selector('source').value = selector('campaign').value = '';
    dialog.showModal();
    load();
  });
  byId('close-outcomes').addEventListener('click', close);
  dialog.addEventListener('cancel', close);
  byId('back-outcomes').addEventListener('click', () => { if (mayLeave()) load(); });
  for (const key of ['kind', 'period', 'source', 'campaign', 'filter', 'search']) selector(key).addEventListener('input', draw);
  control('stage').addEventListener('change', requireConfirmation);
  form.addEventListener('input', () => { dirty = true; });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving || !selected) return;
    const current = epoch;
    const { id, updatedAt } = selected;
    const outcome = Object.fromEntries(new FormData(form));
    outcome.alias = outcome.alias.trim().toUpperCase();
    outcome.confirmed = control('confirmed').checked;
    if (selected.evidence || evidence() !== '000000') outcome.evidence = evidence();
    const endpoint = id.startsWith('FP-') ? '/admin/partnerships/' : '/admin/tickets/';
    saving = true;
    form.inert = true;
    notice('outcome-result', 'Saving privately…');
    try {
      await request(endpoint + encodeURIComponent(id), 'PATCH', { updatedAt, outcome });
      if (current !== epoch) return;
      afterSave(id);
      load('Outcome saved.');
    } catch (error) {
      if (current !== epoch) return;
      if ([404, 409].includes(error.status)) load('This record changed. Check the latest version.');
      else notice('outcome-result', error.message, true);
    } finally {
      saving = false;
      form.inert = false;
    }
  });
  return { reset, check, hasUnsaved: () => dirty || saving };
}
