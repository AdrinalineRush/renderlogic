'use strict';

// The ticket app owns authentication, CSRF, session expiry and sign-out.
function createPartnershipRegister({ byId, el, request, notice, timeAt }) {
  const stages = {
    new: 'New enquiry', qualified: 'Qualified', scheduled: 'Discussion scheduled',
    held: 'Discussion held', reviewed: 'Project reviewed', proposal: 'Proposal in progress',
    diligence: 'In due diligence', agreed: 'Partnership agreed', signed: 'Commitment signed', funded: 'Funds received', closed: 'Closed',
  };
  const roles = { first: 'First-time producer', producer: 'Established producer', finance: 'Financing partner', other: 'Other' };
  const sources = {
    unknown: 'Unknown', google: 'Google Search', maps: 'Google Maps', justdial: 'Justdial',
    bing: 'Bing', linkedin: 'LinkedIn', instagram: 'Instagram', referral: 'Referral',
    event: 'Industry event', whatsapp: 'WhatsApp', portfolio: 'Achu’s portfolio', studio: 'RenderLogic', other: 'Other',
  };
  const methods = { call: 'Phone call', whatsapp: 'WhatsApp', email: 'Email' };
  const notification = {
    manual: 'No email for direct enquiries',
    sent: 'Accepted by Zoho',
    failed: 'Failed. Follow up from the register.',
    uncertain: 'Check Zoho before resending.',
    queued: 'Queued for sending',
  };
  const endpoint = '/admin/partnerships';
  const panel = byId('partnerships');
  const detail = byId('lead-detail');
  const intake = byId('intake');
  const form = byId('new-lead');
  const field = name => form.elements.namedItem(name);
  const search = byId('lead-search');
  const filter = byId('lead-filter');
  const stage = byId('lead-stage');
  const source = byId('lead-source');
  let leads = [];
  let selected;
  let epoch = 0;
  let saving = false;
  let requestId;

  function fill(select, choices) {
    for (const [value, label] of Object.entries(choices)) select.add(new Option(label, value));
  }
  fill(filter, stages);
  fill(stage, Object.fromEntries(Object.entries(stages).filter(([key]) => !['held','reviewed','diligence','signed','funded'].includes(key))));
  filter.add(new Option('Direct service enquiries', 'service'));
  fill(source, sources);
  fill(field('source'), sources);
  fill(field('role'), roles);

  const changed = () => selected && !byId('lead-routing').hidden && (stage.value !== selected.stage || source.value !== selected.source);
  const hasUnsaved = () => Boolean(saving || changed() || (intake.open && requestId));

  function clearDetail() {
    if (detail.open) detail.close();
    selected = undefined;
    for (const id of ['lead-name', 'lead-id', 'lead-facts', 'lead-status']) byId(id).replaceChildren();
    stage.value = 'new';
    source.value = 'unknown';
    byId('edit-lead').hidden = false;
    byId('remove-lead').hidden = true;
  }

  function clearIntake() {
    if (intake.open) intake.close();
    form.reset();
    requestId = undefined;
    field('contact').setCustomValidity('');
    notice('intake-status');
  }

  function syncButtons() {
    for (const input of [...form.elements, ...byId('edit-lead').elements]) input.disabled = saving;
    for (const id of ['close-lead', 'cancel-intake', 'keep-lead', 'confirm-delete-lead']) byId(id).disabled = saving;
    byId('save-lead').disabled = saving || !changed();
  }

  function showWorkspace(active) {
    panel.hidden = !active;
    byId('tickets').hidden = byId('settings').hidden = active;
    byId('inbox-title').textContent = active ? 'Film partnerships' : 'Support inbox';
    byId('open-partnerships').setAttribute('aria-pressed', String(active));
    byId('ticket-inbox').setAttribute('aria-pressed', String(!active));
    const refresh = byId('refresh');
    refresh.title = active ? 'Refresh partnerships' : 'Refresh inbox';
    refresh.setAttribute('aria-label', refresh.title);
  }

  function reset() {
    epoch++;
    saving = false;
    clearIntake();
    clearDetail();
    syncButtons();
    leads = [];
    filter.value = search.value = '';
    for (const id of ['lead-list', 'lead-count', 'lead-rollup', 'lead-intake-counts', 'film-metrics', 'film-metrics-portfolio', 'register-status']) byId(id).replaceChildren();
    for (const cell of byId('lead-totals').querySelectorAll('dd')) cell.textContent = '—';
    panel.querySelector('details').open = false;
    panel.removeAttribute('aria-busy');
    byId('add-lead').disabled = byId('lead-list').inert = false;
    showWorkspace(false);
  }

  function dayKey(date) {
    // India is always UTC+05:30, even when the admin is in another time zone.
    return new Date(date.getTime() + 330 * 60000).toISOString().slice(0, 10);
  }

  const countLabel = (n, label) => n + ' ' + label + (n === 1 ? '' : 's');

  function weeklySummary() {
    const now = new Date();
    const start = dayKey(new Date(now.getTime() - 6 * 86400000));
    const end = dayKey(now);
    const totals = [0, 0, 0];
    let manual = 0;
    const bySource = new Map();
    for (const lead of leads) {
      if (lead.category || lead.contact.toLowerCase() === 'partnership-check@renderlogic.invalid') continue;
      const label = sources[lead.source] || sources.unknown;
      [lead.createdAt, lead.qualifiedAt, lead.scheduledAt].forEach((value, index) => {
        if (!value || !Number.isFinite(Date.parse(value))) return;
        const day = dayKey(new Date(value));
        if (day < start || day > end) return;
        if (!bySource.has(label)) bySource.set(label, [0, 0, 0]);
        bySource.get(label)[index]++;
        totals[index]++;
        if (index === 0 && lead.emailStatus === 'manual') manual++;
      });
    }
    byId('lead-enquiries').textContent = totals[0];
    byId('lead-qualified').textContent = totals[1];
    byId('lead-scheduled').textContent = totals[2];
    byId('lead-intake-counts').textContent = countLabel(totals[0] - manual, 'website submission') +
      ' · ' + manual + (manual === 1 ? ' direct enquiry logged' : ' direct enquiries logged');
    const rows = [...bySource].sort((a, b) => b[1][1] - a[1][1] || b[1][2] - a[1][2]);
    if (!rows.length) rows.push(['All sources', totals]);
    byId('lead-rollup').replaceChildren(...rows.map(([name, values]) => {
      const row = el('tr');
      const heading = el('th', '', name);
      heading.scope = 'row';
      row.append(heading, ...values.map(count => el('td', '', count)));
      return row;
    }));
  }

  async function loadTraffic(attempt) {
    const summary = byId('film-metrics');
    summary.textContent = 'Loading website activity…';
    byId('film-metrics-portfolio').textContent = '';
    try {
      const { days } = await request('/admin/film-metrics');
      if (epoch !== attempt) return;
      const total = key => days.reduce((sum, row) => sum + Number(row[key] || 0), 0);
      summary.textContent = [
        countLabel(total('views'), 'page view'), countLabel(total('whatsapp'), 'WhatsApp click'),
        countLabel(total('calls'), 'phone click'), countLabel(total('starts'), 'form start'),
      ].join(' · ');
      // Shown apart from the line above, which still covers the two partnership pages only.
      byId('film-metrics-portfolio').textContent = 'Producer guides · ' + [
        countLabel(total('guideViews'), 'view'), countLabel(total('guideCalls'), 'phone click'),
      ].join(' · ') + '   /   Portfolio homepage · ' + [
        countLabel(total('homeWhatsapp'), 'WhatsApp click'), countLabel(total('homeEmails'), 'email click'),
      ].join(' · ');
    } catch {
      if (epoch === attempt) summary.textContent = 'Website activity unavailable.';
    }
  }

  function list() {
    const q = search.value.trim().toLowerCase();
    const matches = leads.filter(item =>
      (!filter.value || (filter.value === 'service' ? item.category : !item.category && filter.value === item.stage)) &&
      [item.name, item.location, item.id, item.followUp?.alias || ''].some(text => text.toLowerCase().includes(q)));
    byId('lead-count').textContent = matches.length + ' of ' + leads.length;
    const buttons = matches.map(item => {
      const button = el('button', 'lead-row');
      const who = el('span');
      who.append(el('strong', '', item.name), el('small', '', item.location));
      const state = el('span', 'status', item.category ? 'Service · ' + item.stage : stages[item.stage]);
      state.dataset.stage = item.stage;
      button.append(who, el('span', 'lead-role', roles[item.role]), state,
        el('span', 'lead-origin', sources[item.source] || item.source || sources.unknown), timeAt(item.createdAt, true));
      button.addEventListener('click', () => showDetail(item));
      return button;
    });
    if (!buttons.length) buttons.push(el('p', 'register-help', leads.length ? 'No matching enquiries.' : 'No partnership enquiries yet.'));
    byId('lead-list').replaceChildren(...buttons);
  }

  async function refresh(message = '') {
    if (saving || panel.hidden || detail.open || intake.open) return;
    const attempt = ++epoch;
    panel.setAttribute('aria-busy', 'true');
    byId('add-lead').disabled = byId('lead-list').inert = true;
    notice('register-status', 'Loading enquiries…');
    loadTraffic(attempt);
    try {
      const result = await request(endpoint);
      if (attempt !== epoch) return;
      leads = result.leads;
      list();
      weeklySummary();
      notice('register-status', message);
    } catch (error) {
      if (attempt !== epoch) return;
      notice('register-status', [message, error.message, 'The register may be out of date. Refresh to retry.'].filter(Boolean).join(' '), true);
    } finally {
      if (attempt === epoch) {
        panel.removeAttribute('aria-busy');
        byId('add-lead').disabled = byId('lead-list').inert = false;
      }
    }
  }

  function contactLink(item) {
    const text = String(item.contact);
    const phone = text.replace(/[ ()-]/g, '');
    let href;
    if (item.method === 'email' && /^[^\s@]+@[^\s@]+$/.test(text)) {
      href = 'mailto:' + encodeURIComponent(text).replace('%40', '@');
    } else if (/^\+[1-9]\d{6,14}$/.test(phone)) {
      href = item.method === 'whatsapp' ? 'https://wa.me/' + phone.slice(1) : 'tel:' + phone;
    }
    if (!href) return text;
    const link = el('a', '', text);
    link.href = href;
    link.rel = 'noopener noreferrer';
    if (item.method === 'whatsapp') link.target = '_blank';
    return link;
  }

  function showDetail(item) {
    selected = item;
    byId('lead-name').textContent = item.name;
    byId('lead-id').replaceChildren(item.id + ' · ', timeAt(item.createdAt));
    const facts = byId('lead-facts');
    facts.replaceChildren();
    for (const [label, value] of [
      [methods[item.method], contactLink(item)], ['City or country', item.location],
      ['Preferred time', item.time], ['Role', roles[item.role]], ['Background', item.background],
      ['Purpose', item.category === 'vfx' ? 'Colour and VFX' : item.category === 'film' ? 'Film production or editing' : 'Partnership'],
      ['Agent ID', item.followUp?.alias], ['Recorded stage', item.category ? item.stage : stages[item.stage]],
      ['Received via', item.emailStatus === 'manual' ? 'Direct enquiry' : 'Website form'],
      ['Internal notification', notification[item.emailStatus] || 'Status unavailable'],
      ['Original website source', sources[item.websiteSource]],
      ['Interest', item.interest], ['Budget', item.privateBudget && 'Discuss privately'],
      ['First qualified', item.qualifiedAt && timeAt(item.qualifiedAt)],
      ['First scheduled', item.scheduledAt && timeAt(item.scheduledAt)],
    ]) {
      if (!value) continue;
      const description = el('dd');
      description.append(value);
      facts.append(el('dt', '', label), description);
    }
    stage.value = item.stage;
    source.value = item.source || 'unknown';
    byId('lead-routing').hidden = byId('save-lead').hidden = Boolean(item.category || !stage.value);
    syncButtons();
    detail.showModal();
  }

  // A later refresh or a sign-out invalidates results still in flight.
  async function write(status, operation) {
    if (saving) return;
    const attempt = ++epoch;
    saving = true;
    syncButtons();
    notice(status, 'Saving…');
    let message;
    try {
      message = await operation();
      if (epoch !== attempt) return;
      clearDetail();
      clearIntake();
    } catch (error) {
      if (epoch !== attempt) return;
      if (status === 'lead-status' && [404, 409].includes(error.status)) {
        clearDetail();
        message = 'This enquiry changed or was removed. Check the latest register before trying again.';
      } else {
        notice(status, error.message, true);
        return;
      }
    } finally {
      if (epoch === attempt) {
        saving = false;
        syncButtons();
      }
    }
    if (epoch === attempt) {
      await refresh(message);
      if (epoch === attempt + 1 && !intake.open && !detail.open) search.focus();
    }
  }

  function closeDetail(event) {
    event.preventDefault();
    if (saving || (changed() && !confirm('Discard unsaved changes?'))) return;
    clearDetail();
  }
  detail.addEventListener('cancel', closeDetail);
  byId('close-lead').addEventListener('click', closeDetail);
  byId('edit-lead').addEventListener('change', syncButtons);
  byId('edit-lead').addEventListener('submit', event => {
    event.preventDefault();
    if (!changed()) return;
    const data = { stage: stage.value, source: source.value, updatedAt: selected.updatedAt };
    write('lead-status', async () => {
      const { lead } = await request(endpoint + '/' + encodeURIComponent(selected.id), 'PATCH', data);
      if (!lead?.id) throw new Error('Update unconfirmed. Refresh the register.');
      return 'Enquiry updated.';
    });
  });
  byId('delete-lead').addEventListener('click', () => {
    byId('edit-lead').hidden = true;
    byId('remove-lead').hidden = false;
    byId('keep-lead').focus();
  });
  byId('keep-lead').addEventListener('click', () => {
    byId('edit-lead').hidden = false;
    byId('remove-lead').hidden = true;
    byId('delete-lead').focus();
  });
  byId('confirm-delete-lead').addEventListener('click', () => {
    const url = endpoint + '/' + encodeURIComponent(selected.id) + '?updatedAt=' + encodeURIComponent(selected.updatedAt);
    write('lead-status', async () => {
      const { deleted } = await request(url, 'DELETE');
      if (!deleted) throw new Error('Deletion unconfirmed. Refresh the register.');
      return 'Enquiry deleted.';
    });
  });

  function syncContact() {
    const email = field('method').value === 'email';
    const contact = field('contact');
    contact.type = email ? 'email' : 'tel';
    contact.maxLength = email ? 254 : 32;
    contact.placeholder = email ? 'name@example.com' : '+91 …';
    byId('contact-label').textContent = email ? 'Email address' : 'Phone with country code';
    contact.setCustomValidity('');
  }
  function closeIntake(event) {
    event.preventDefault();
    if (saving || (requestId && !confirm('Discard the unsaved enquiry?'))) return;
    clearIntake();
  }
  byId('add-lead').addEventListener('click', () => {
    syncContact();
    intake.showModal();
  });
  byId('cancel-intake').addEventListener('click', closeIntake);
  intake.addEventListener('cancel', closeIntake);
  field('method').addEventListener('change', syncContact);
  field('contact').addEventListener('input', () => field('contact').setCustomValidity(''));
  form.addEventListener('input', () => { requestId ||= crypto.randomUUID(); });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    if (!data.category) delete data.category;
    if (data.method !== 'email' && !/^\+[1-9]\d{6,14}$/.test(data.contact.replace(/[ ()-]/g, ''))) {
      field('contact').setCustomValidity('Include a country code starting with + and 7 to 15 digits.');
      field('contact').reportValidity();
      return;
    }
    data.privateBudget = field('privateBudget').checked;
    data.consent = field('consent').checked;
    data.requestId = requestId ||= crypto.randomUUID();
    write('intake-status', async () => {
      const result = await request(endpoint, 'POST', data);
      if (!result.id) throw new Error('Save unconfirmed. Check the register before retrying.');
      return 'Direct enquiry saved.';
    });
  });

  filter.addEventListener('change', list);
  search.addEventListener('input', list);

  function choose(active) {
    if (byId('workspace').hidden || saving || intake.open || detail.open || panel.hidden === !active) return;
    if (active) {
      showWorkspace(true);
      refresh();
    } else reset();
  }
  function switchTo(active) {
    if (saving) return;
    history.replaceState(null, '', location.pathname + (active ? '#partnerships' : ''));
    choose(active);
  }
  const openFromLink = () => choose(location.hash === '#partnerships');
  byId('ticket-inbox').addEventListener('click', () => switchTo(false));
  byId('open-partnerships').addEventListener('click', () => switchTo(true));
  window.addEventListener('hashchange', openFromLink);
  byId('desk-switch').hidden = false;
  return { reset, refresh, hasUnsaved, openFromLink, get active() { return !panel.hidden; }, get saving() { return saving; } };
}
