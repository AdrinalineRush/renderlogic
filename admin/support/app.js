'use strict';

const byId = (id) => document.getElementById(id);
const statuses = { open: 'Open', in_progress: 'In progress', waiting: 'Waiting', resolved: 'Resolved', closed: 'Closed' };
const priorities = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };
const categories = { support: 'Software support', demo: 'Demo request', film: 'Film brief', vfx: 'Colour and VFX brief', development: 'Development', general: 'General' };
const mailStates = { sent: 'sent', queued: 'queued', uncertain: 'acceptance unknown. Check Zoho before resending.', failed: 'failed', disabled: 'unavailable' };
const pageSize = 30;
const narrow = matchMedia('(max-width: 840px)');
const workspace = byId('workspace');
const rows = byId('rows');
const reader = document.querySelector('.reader');
const dialog = byId('confirm');
const loginButton = byId('login').querySelector('button');
const drafts = new Map();
const counts = new Map();
let csrfToken = '';
let generation = 0;
let listRequest = 0;
let detailRequest = 0;
let offset = 0;
let filter = '';
let query = '';
let ticket;
let mode = 'note';
let saving = false;
let checking = false;
let partnerships;
let outcomes;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function notice(id, message = '', error = false) {
  const node = byId(id);
  node.textContent = message;
  node.classList.toggle('error', error);
}

function timeAt(value, brief = false) {
  const date = new Date(value);
  const time = el('time');
  if (Number.isNaN(date.getTime())) return time;
  time.dateTime = date.toISOString();
  time.title = date.toLocaleString();
  time.textContent = date.toLocaleString(undefined, brief
    ? { month: 'short', day: 'numeric' }
    : { dateStyle: 'medium', timeStyle: 'short' });
  return time;
}

function showMail(node, label, state) {
  node.dataset.mail = state || '';
  node.textContent = Object.hasOwn(mailStates, state) ? label + ' ' + mailStates[state] : '';
}

function clearPreview() {
  if (dialog.open) dialog.close();
  byId('recipient').textContent = '';
  byId('outgoing').textContent = '';
}

function lock(message = '') {
  generation++;
  listRequest++;
  detailRequest++;
  csrfToken = '';
  clearPreview();
  closeMail();
  partnerships?.reset();
  outcomes?.reset();
  drafts.clear();
  ticket = undefined;
  saving = false;
  offset = 0;
  query = filter = '';
  workspace.hidden = true;
  workspace.classList.remove('reading');
  byId('access').hidden = false;
  byId('details').hidden = true;
  byId('key').value = '';
  byId('query').value = '';
  byId('draft').value = '';
  for (const id of ['number', 'category', 'product', 'subject', 'requester', 'email', 'created', 'message',
    'confirmation', 'feedback', 'audience', 'compose-feedback', 'events', 'session-message', 'rows', 'page-range']) {
    byId(id).replaceChildren();
  }
  byId('created').removeAttribute('datetime');
  byId('created').removeAttribute('title');
  byId('key').disabled = loginButton.disabled = false;
  for (const id of ['logout', 'refresh', 'settings']) byId(id).disabled = false;
  notice('login-message', message, Boolean(message));
}

async function request(path, method = 'GET', data) {
  const attempt = generation;
  const headers = {Accept: 'application/json'};
  if (data) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken;
  let response;
  let payload;
  try {
    response = await fetch('/api/support' + path, {
      method, headers, body: data ? JSON.stringify(data) : undefined,
      cache: 'no-store', credentials: 'same-origin', redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    payload = method === 'DELETE' && response.status === 204 ? {} : await response.json();
  } catch {
    throw new Error('Could not reach the support service. Check your connection.');
  }
  if (attempt !== generation) throw new Error('Session changed.');
  if (response.status === 401 && csrfToken) lock('Session expired. Sign in again.');
  if (!response.ok || !payload || typeof payload !== 'object') {
    const error = new Error(typeof payload?.error === 'string' ? payload.error : 'Could not complete this request.');
    error.status = response.status;
    throw error;
  }
  return payload;
}

function unlock(session) {
  if (!session.authenticated || !session.csrfToken) throw new Error('Sign in with a valid admin key.');
  generation++;
  csrfToken = session.csrfToken;
  byId('key').value = '';
  byId('access').hidden = true;
  workspace.hidden = false;
  syncFilters();
  setEmpty('Select a ticket', 'Choose a request from the inbox to view the conversation.');
  loadRows();
  partnerships?.openFromLink();
  outcomes?.check();
  byId(partnerships?.active ? 'open-partnerships' : 'query').focus();
}

async function checkSession() {
  if (checking || saving) return;
  checking = true;
  const attempt = generation;
  try {
    const result = await request('/session');
    if (!result.authenticated) lock(csrfToken ? 'Session expired. Sign in again.' : '');
    else if (!csrfToken) unlock(result);
    else if (result.csrfToken) csrfToken = result.csrfToken;
  } catch (error) {
    if (attempt === generation) lock(error.message);
  } finally {
    checking = false;
  }
}

byId('login').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (loginButton.disabled) return;
  const key = byId('key').value;
  byId('key').disabled = loginButton.disabled = true;
  notice('login-message', 'Signing in…');
  try {
    unlock(await request('/session', 'POST', { key }));
  } catch (error) {
    lock(error.status === 401 ? 'Invalid access key.' : error.message);
    byId('key').focus();
  }
});

byId('logout').addEventListener('click', async () => {
  if (saving || partnerships?.saving || (hasUnsaved() && !confirm('Sign out and discard unsaved changes?'))) return;
  byId('logout').disabled = true;
  try {
    await request('/session', 'DELETE');
    lock();
    byId('key').focus();
  } catch (error) {
    if (!csrfToken) return;
    notice('session-message', 'Sign out failed. ' + error.message, true);
    byId('logout').disabled = false;
  }
});

function setEmpty(title, text = '') {
  byId('details').hidden = true;
  byId('placeholder').hidden = false;
  byId('placeholder').replaceChildren(el('strong', '', title), el('span', '', text));
}

function syncFilters() {
  byId('status-filter').value = filter;
  byId('queue-title').textContent = statuses[filter] || 'All tickets';
  for (const button of byId('filters').children) {
    button.setAttribute('aria-pressed', String(button.dataset.status === filter));
  }
}

function selectFilter(status) {
  filter = status;
  offset = 0;
  syncFilters();
  loadRows();
}

for (const [key, title] of Object.entries({'': 'All tickets', ...statuses})) {
  const button = el('button');
  button.dataset.status = key;
  if (!key) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS(svg.namespaceURI, 'use');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', '#inbox');
    svg.append(use);
    button.append(svg);
  }
  const count = el('span', 'count');
  counts.set(key, count);
  button.append(title, count);
  button.addEventListener('click', () => selectFilter(key));
  byId('filters').append(button);
  byId('status-filter').add(new Option(title, key));
  if (key) byId('status').add(new Option(title, key));
}
for (const [key, title] of Object.entries(priorities)) byId('priority').add(new Option(title, key));

byId('status-filter').addEventListener('change', event => selectFilter(event.target.value));
byId('search').addEventListener('submit', event => {
  event.preventDefault();
  query = byId('query').value.trim();
  offset = 0;
  loadRows();
});
byId('query').addEventListener('input', () => {
  if (query && !byId('query').value) {
    query = '';
    offset = 0;
    loadRows();
  }
});
byId('previous').addEventListener('click', () => { offset = Math.max(0,offset-pageSize); loadRows(); });
byId('next').addEventListener('click', () => { offset += pageSize; loadRows(); });
byId('refresh').addEventListener('click', () => {
  outcomes?.check();
  if (partnerships?.active) return partnerships.refresh();
  loadRows(true);
  if (ticket && !routingChanged()) loadTicket(ticket.id, { preserveMode: true });
});

function makeRow(item) {
  const button = el('button', 'row');
  button.dataset.ticket = item.id;
  if (item.id === ticket?.id) button.setAttribute('aria-current', 'true');
  const first = el('span','row-top');
  first.append(el('span', '', item.id), timeAt(item.updatedAt,true));
  const meta = el('span', 'row-meta');
  const status = el('span','status',statuses[item.status]);
  status.dataset.status = item.status;
  const sender = el('span','sender',item.name);
  meta.append(sender, status);
  button.append(first,el('strong','',item.subject),meta);
  const flags = [];
  if (item.priority === 'high' || item.priority === 'urgent') flags.push(priorities[item.priority] + ' priority');
  if (['film', 'vfx'].includes(item.category)) flags.push('Outcome · ' + (item.stage || 'new') + (item.followUp?.alias ? ' · ' + item.followUp.alias : ''));
  if (item.emailStatus === 'uncertain') flags.push('Check confirmation in Zoho');
  if (item.emailStatus === 'failed') flags.push('Confirmation failed');
  if (item.replyIssueAt) flags.push('Check the last reply in the history');
  if (flags.length) button.append(el('span',item.priority === 'urgent' ? 'flag urgent' : 'flag', flags.join(' · ')));
  button.addEventListener('click', () => {
    if (saving) return;
    if (item.id === ticket?.id) {
      workspace.classList.add('reading');
      byId('subject').focus();
      return;
    }
    if (routingChanged() && !confirm('Discard unsaved status or priority changes?')) return;
    loadTicket(item.id, { open: true });
  });
  return button;
}

async function loadRows(preserve = false) {
  if (!csrfToken) return;
  const serial = ++listRequest;
  const scroll = preserve ? rows.scrollTop : 0;
  rows.setAttribute('aria-busy','true');
  byId('previous').disabled = byId('next').disabled = true;
  byId('page-range').textContent = 'Loading tickets…';
  const params = new URLSearchParams({offset,limit:pageSize});
  if (query) params.set('q',query);
  if (filter) params.set('status',filter);
  try {
    const data = await request('/admin/tickets?' + params);
    if (serial !== listRequest) return;
    if (offset && !data.tickets.length) {
      offset = Math.max(0,offset-pageSize);
      return loadRows();
    }
    const total = Number(data.total);
    let sum = 0;
    for (const key of Object.keys(statuses)) {
      const value = Number(data.counts[key] || 0);
      sum += value;
      counts.get(key).textContent = value;
    }
    counts.get('').textContent = sum;
    rows.replaceChildren(...data.tickets.map(makeRow));
    if (!data.tickets.length) {
      const empty = el('div','empty');
      empty.append(el('strong','',filter || query ? 'No matching tickets' : 'No tickets yet'));
      if (filter || query) {
        const reset = el('button','','Clear filters');
        reset.addEventListener('click', () => {
          byId('query').value = query = '';
          selectFilter('');
          byId('query').focus();
        });
        empty.append(reset);
      }
      rows.append(empty);
    }
    rows.scrollTop = scroll;
    byId('page-range').textContent = total ? (offset + 1) + '–' + (offset + data.tickets.length) + ' of ' + total : '0 tickets';
    byId('previous').disabled = offset === 0;
    byId('next').disabled = offset + data.tickets.length >= total;
  } catch (error) {
    if (serial !== listRequest) return;
    rows.replaceChildren(el('div','empty',error.message));
    byId('page-range').textContent = 'Refresh to try again';
  } finally {
    if (serial === listRequest) rows.removeAttribute('aria-busy');
  }
}

function historyItem(event) {
  if (event.kind === 'change') {
    const line = el('div','change');
    line.append(el('span','',event.body),timeAt(event.createdAt));
    return line;
  }
  const internal = event.kind === 'note';
  const block = el('div',internal ? 'event note' : 'event');
  const heading = el('div','event-heading');
  heading.append(el('strong','', internal ? 'Private note' : 'Email reply'),timeAt(event.createdAt));
  block.append(heading,el('p','body',event.body));
  if (!internal) {
    const state = el('span','delivery');
    showMail(state, 'Email',event.emailStatus);
    block.append(state);
  }
  return block;
}

function showTicket(data, preserveMode = false) {
  ticket = data.ticket;
  byId('placeholder').hidden = true;
  byId('details').hidden = false;
  byId('number').textContent = ticket.id;
  byId('subject').textContent = ticket.subject;
  byId('requester').textContent = ticket.name;
  byId('email').textContent = ticket.email;
  byId('message').textContent = ticket.message;
  byId('category').textContent = categories[ticket.category] || ticket.category;
  byId('product').textContent = ticket.product || (['film', 'vfx'].includes(ticket.category)
    ? [ticket.source || 'unknown', ticket.campaign || 'unknown', 'Outcome · ' + (ticket.stage || 'new'), ticket.followUp?.alias].filter(Boolean).join(' / ')
    : '');
  byId('status').value = ticket.status;
  byId('priority').value = ticket.priority;
  const created = timeAt(ticket.createdAt);
  created.id = 'created';
  byId('created').replaceWith(created);
  showMail(byId('confirmation'),'Confirmation email',ticket.emailStatus);
  const events = data.events.filter(e => ['change','note','reply'].includes(e.kind))
    .sort((a,b) => Date.parse(a.createdAt)-Date.parse(b.createdAt));
  byId('events').replaceChildren(...events.map(historyItem));
  for (const row of rows.querySelectorAll('.row')) {
    if (row.dataset.ticket === ticket.id) row.setAttribute('aria-current','true');
    else row.removeAttribute('aria-current');
  }
  notice('feedback');
  setMode(preserveMode ? mode : 'note');
}

async function loadTicket(id, options = {}) {
  const serial = ++detailRequest;
  if (options.open) {
    workspace.classList.add('reading');
    setEmpty('Loading ticket…');
    ticket = undefined;
  }
  reader.setAttribute('aria-busy','true');
  try {
    const data = await request('/admin/tickets/' + encodeURIComponent(id));
    if (serial !== detailRequest) return;
    showTicket(data,options.preserveMode);
    if (options.open) {
      reader.scrollTop = 0;
      byId('subject').focus({preventScroll:true});
    }
    if (options.conflict) {
      notice('feedback','Another update changed this ticket. The latest version is shown. Check the history and reapply your changes.',true);
      reader.scrollTop = 0;
    }
  } catch (error) {
    if (serial !== detailRequest) return;
    if (ticket) notice('feedback',error.message,true);
    else {
      setEmpty('Could not load ticket',error.message);
      const retry = el('button','','Try again');
      retry.addEventListener('click', () => loadTicket(id,options));
      byId('placeholder').append(retry);
    }
  } finally {
    if (serial === detailRequest) reader.removeAttribute('aria-busy');
  }
}

byId('back').addEventListener('click', () => {
  workspace.classList.remove('reading');
  (rows.querySelector('[aria-current]') || byId('query')).focus();
});

function routingChanged() {
  return ticket && (byId('status').value !== ticket.status || byId('priority').value !== ticket.priority);
}

function hasUnsaved() {
  return Boolean(csrfToken && (drafts.size || routingChanged() || saving || partnerships?.hasUnsaved() || outcomes?.hasUnsaved()));
}

function syncControls() {
  const value = byId('draft').value;
  byId('length').textContent = value.length + ' / 4000';
  for (const id of ['logout','refresh','settings','back','note','reply','draft','status','priority']) byId(id).disabled = saving;
  byId('update').disabled = saving || !routingChanged();
  byId('submit').disabled = saving || !value.trim();
}

function draftKey() {
  return ticket.id + '/' + mode;
}

function setMode(nextMode) {
  mode = nextMode;
  const internal = mode === 'note';
  notice('compose-feedback');
  byId('note').setAttribute('aria-pressed',String(internal));
  byId('reply').setAttribute('aria-pressed',String(!internal));
  byId('audience').textContent = internal ? 'Private note · Only visible to admins' : 'Email reply to ' + ticket.email;
  byId('submit').textContent = internal ? 'Save note' : 'Review email';
  byId('draft').value = drafts.get(draftKey()) || '';
  byId('draft').placeholder = internal ? 'Add context for the team…' : 'Write a reply…';
  syncControls();
}

byId('note').addEventListener('click', () => setMode('note'));
byId('reply').addEventListener('click', () => setMode('reply'));
byId('draft').addEventListener('input', () => {
  if (!ticket) return;
  const text = byId('draft').value;
  if (text.trim()) drafts.set(draftKey(),text);
  else drafts.delete(draftKey());
  notice('compose-feedback');
  syncControls();
});
for (const id of ['status','priority']) byId(id).addEventListener('change',syncControls);

async function save(change, kind) {
  if (saving || !ticket) return;
  const attempt = generation;
  const id = ticket.id;
  const alert = kind === 'change' ? 'feedback' : 'compose-feedback';
  const choice = {status:byId('status').value,priority:byId('priority').value};
  detailRequest++;
  saving = true;
  syncControls();
  notice(alert,'Saving…');
  try {
    const result = await request('/admin/tickets/' + encodeURIComponent(id),'PATCH',{...change,updatedAt:ticket.updatedAt});
    if (kind !== 'change') drafts.delete(draftKey());
    showTicket(result,true);
    if (kind !== 'change') {
      // Sending a message must not silently apply or discard a pending routing edit.
      byId('status').value = choice.status;
      byId('priority').value = choice.priority;
    }
    const messages = { sent:'Email sent.', queued:'Reply saved. Email queued.', uncertain:'Reply saved. Check Zoho before resending.', failed:'Reply saved. Email failed.', disabled:'Reply saved. Email is unavailable.' };
    if (kind === 'reply') {
      const latest = result.events.filter(e => e.kind === 'reply').sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt))[0];
      notice(alert,messages[latest?.emailStatus] || 'Reply saved. Check the email status in the history.', ['failed','disabled','uncertain'].includes(latest?.emailStatus));
    } else notice(alert,kind === 'change' ? 'Ticket updated.' : 'Private note saved.');
    loadRows(true);
  } catch (error) {
    if (attempt !== generation) return;
    if (error.status === 409) {
      await loadTicket(id,{preserveMode:true,conflict:true});
      loadRows(true);
    } else {
      const uncertain = !error.status || error.status >= 500;
      notice(alert,error.message + (uncertain ? ' Refresh and check the history before trying again.' : ''),true);
    }
  } finally {
    if (attempt === generation) {
      saving = false;
      syncControls();
      if (kind !== 'change' && byId(alert).textContent) byId(alert).scrollIntoView({block:'nearest'});
    }
  }
}

byId('update').addEventListener('click', () => {
  const changes = {};
  if (byId('status').value !== ticket.status) changes.status = byId('status').value;
  if (byId('priority').value !== ticket.priority) changes.priority = byId('priority').value;
  save(changes,'change');
});

byId('compose').addEventListener('submit', event => {
  event.preventDefault();
  if (saving || !ticket || !byId('draft').value.trim()) return;
  if (mode === 'note') return save({note:byId('draft').value.trim()},'note');
  byId('recipient').textContent = ticket.id + ' · To ' + ticket.email;
  byId('outgoing').textContent = byId('draft').value.trim();
  dialog.showModal();
});
byId('cancel').addEventListener('click',clearPreview);
byId('send').addEventListener('click', () => {
  const reply = byId('outgoing').textContent;
  clearPreview();
  if (mode === 'reply' && reply) save({reply},'reply');
});

const mail = byId('mail');
let verifying = false;
let mailRequest = 0;

function closeMail() {
  mailRequest++;
  verifying = false;
  byId('token').value = '';
  byId('mail-info').hidden = true;
  if (mail.open) mail.close();
}

function enableMailForm(enabled) {
  for (const id of ['mail-close','test-mail','token','region']) byId(id).disabled = !enabled;
}

async function loadMail() {
  const serial = ++mailRequest;
  byId('mail-info').hidden = true;
  notice('mail-status','Checking email configuration…');
  try {
    const settings = await request('/admin/mail');
    if (serial !== mailRequest) return;
    byId('region').value = settings.region || 'in';
    byId('mail-enabled').textContent = settings.configured ? 'Configured' : 'Setup needed';
    byId('mail-from').textContent = settings.from;
    byId('mail-queue').textContent = String(settings.queued);
    byId('mail-info').hidden = false;
    notice('mail-status');
  } catch (error) {
    if (serial === mailRequest) notice('mail-status',error.message,true);
  }
}

byId('settings').addEventListener('click', () => {
  notice('mail-result');
  enableMailForm(true);
  mail.showModal();
  loadMail();
});
byId('mail-close').addEventListener('click',closeMail);
mail.addEventListener('cancel',event => {
  event.preventDefault();
  if (!verifying) closeMail();
});

byId('mail-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (verifying || !byId('token').value.trim()) return;
  const serial = mailRequest;
  verifying = true;
  enableMailForm(false);
  const token = byId('token').value.trim();
  byId('token').value = '';
  notice('mail-result','Waiting for Zoho to accept the test email…');
  try {
    await request('/admin/mail','POST',{token,region:byId('region').value});
    if (serial !== mailRequest) return;
    notice('mail-result','Zoho accepted the test email. Settings saved. Queued emails will retry automatically.');
    await loadMail();
    loadRows(true);
  } catch (error) {
    if (serial !== mailRequest) return;
    // Never display a provider response that could echo a credential.
    notice('mail-result',error.status === 429 ? 'Too many attempts. Wait before retrying.' : 'Could not verify the settings. Check the region, token and sender before retrying.',true);
  } finally {
    verifying = false;
    enableMailForm(true);
    if (mail.open) byId('mail-result').scrollIntoView({block:'nearest'});
  }
});

// Keep the key and CSRF token off disk, including when restoring a cached page.
window.addEventListener('beforeunload',event => {
  if (hasUnsaved() || verifying) {
    event.preventDefault();
    event.returnValue = true;
  }
});
window.addEventListener('pagehide',() => lock());
window.addEventListener('pageshow',event => { if (event.persisted) checkSession(); });
document.addEventListener('visibilitychange',() => {
  if (document.visibilityState === 'visible' && csrfToken && !verifying) checkSession();
});
setInterval(() => {
  if (csrfToken && !document.hidden && !verifying) checkSession();
}, 60000);
if (typeof createPartnershipRegister === 'function') {
  partnerships = createPartnershipRegister({ byId, el, request, notice, timeAt });
}
if (typeof createOutcomeReport === 'function') {
  outcomes = createOutcomeReport({
    byId, el, request, notice,
    canOpen: () => Boolean(csrfToken && !saving && !partnerships?.saving && !routingChanged()),
    showPartners: () => partnerships?.active,
    afterSave(id) {
      if (id.startsWith('FP-')) partnerships?.refresh();
      else {
        loadRows(true);
        if (ticket?.id === id && !routingChanged()) loadTicket(id, { preserveMode: true });
      }
    },
  });
} else byId('open-outcomes').hidden = true;
notice('login-message','Checking session…');
checkSession();
