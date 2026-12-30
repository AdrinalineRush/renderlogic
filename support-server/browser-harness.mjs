// Both real sites in a browser, with every request answered on this machine.
// PLAYWRIGHT_MODULE may name a local module. PORTFOLIO_ROOT may name an achuvijayan checkout. By default
// that is the folder beside this one. Without it, journeys that need the real portfolio stop with an error.
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createService, adminKey } = require('./fixture.cjs');
const { filmEvents } = require('../api/_lib/film-metrics.js');
const { redirects } = require('../vercel.json');
export { adminKey };
export const site = 'https://www.renderlogic.in', portfolio = 'https://www.achuvijayan.com';
const root = path.resolve(import.meta.dirname, '..');
const portfolioRoot = process.env.PORTFOLIO_ROOT || path.resolve(root, '../achuvijayan');

// Requests are answered by route() below. Anything that slips past it, such as an early connection or a
// browser's own background request, meets this trap instead of the internet, and is written down.
export async function launch(engine) {
  const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const escaped = [];
  const trap = createServer((req, res) => { escaped.push(req.url); res.writeHead(502).end(); });
  trap.on('connect', (req, socket) => { escaped.push(req.url); socket.on('error', () => {}); socket.end('HTTP/1.1 502 Blocked\r\n\r\n'); });
  await new Promise(ready => trap.listen(0, '127.0.0.1', ready));
  const browser = await pw[engine].launch({ proxy: { server: 'http://127.0.0.1:' + trap.address().port } });
  // A window closed while it is still loading or sending can let a request past route(). WebKit even lets a
  // count through. Leaving every page first lets those requests finish here or stop.
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async options => {
    const context = await newContext(options), end = context.close.bind(context);
    context.close = async () => {
      await Promise.all(context.pages().map(page => {
        page.removeAllListeners('pageerror'); // A test's own setup script can fail on the blank page.
        return page.goto('about:blank').catch(() => {});
      }));
      await end();
    };
    return context;
  };
  // Prove the trap works before relying on it. This request reaches the trap and goes no further.
  const probe = await browser.newPage();
  await assert.rejects(probe.goto('https://example.com/', { timeout: 10000 }));
  await probe.close();
  assert(escaped.some(url => url.includes('example.com')), 'the trap must see what route() does not');
  escaped.length = 0;
  return { browser, async close() {
    await browser.close(); trap.close();
    // Two known early connections, blocked here like the rest. The ad page prepares one to YouTube's picture
    // host. WebKit opens an empty one to each page's own host and never sends a request on it.
    const early = ['i.ytimg.com', ...(engine === 'webkit' ? ['www.renderlogic.in', 'www.achuvijayan.com', 'www.youtube-nocookie.com'] : [])];
    assert.deepEqual([...new Set(escaped)].filter(url => !early.includes(url.replace(/:443$/, ''))), [], 'nothing else tried to leave this machine');
  } };
}

// Apply the rules Vercel will: an exact path and exact query values. The visitor's own query travels along.
export function redirected(url) {
  const rule = redirects.find(r => r.source === url.pathname && (r.has || []).every(h => url.searchParams.get(h.key) === h.value));
  return rule?.destination.startsWith('/') ? rule.destination + url.search : null;
}
function fileFor(base, pathname) {
  const file = path.join(base, decodeURIComponent(pathname), pathname.endsWith('/') ? 'index.html' : '');
  return existsSync(file) && statSync(file).isFile() ? file : null;
}

export async function visit(browser, { webdriver = false, init, width = 1280, js = true, clock = false, standIn = false, send, configured = true, reply } = {}) {
  if (!standIn && !existsSync(path.join(portfolioRoot, 'visit-source.js'))) throw new Error('Set PORTFOLIO_ROOT to an achuvijayan checkout.');
  const service = createService({ configured, send });
  const record = filmEvents(service.db);
  const seen = { analytics: [], pageCounter: 0, alerts: [], counts: [], posts: [], video: [], errors: [], unexpected: [] };
  const context = await browser.newContext({ viewport: { width, height: 860 }, reducedMotion: 'reduce', serviceWorkers: 'block', javaScriptEnabled: js });
  if (clock) await context.clock.install({ time: new Date('2027-01-04T06:30:00Z') });
  if (js) await context.addInitScript(flag => Object.defineProperty(navigator, 'webdriver', { value: flag }), webdriver);
  if (init) await context.addInitScript(init);
  const state = { loseNextReply: false };
  await context.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.protocol !== 'https:') return route.continue(); // In-memory artwork, such as blob: URLs.
    if (u.origin === site && u.pathname === '/api/film-events') {
      const body = req.postData(), out = {}, origin = req.headers().origin;
      seen.counts.push(JSON.parse(body));
      await record({ method: 'POST', body, headers: { host: 'www.renderlogic.in', origin, 'content-type': 'text/plain' } },
        { setHeader() {}, status(code) { out.code = code; return this; }, end() { return out; } });
      assert.equal(out.code, 204, 'the counter accepts ' + body + ' from ' + origin);
      return route.fulfill({ status: 204 });
    }
    if (u.origin === site && u.pathname.startsWith('/api/support/')) {
      const body = req.postData();
      seen.posts.push({ path: u.pathname, body: JSON.parse(body) });
      const result = await service.request(req.method(), u.pathname.slice(12), { body });
      if (state.loseNextReply) { state.loseNextReply = false; return route.abort('connectionreset'); }
      return route.fulfill({ status: result.status, headers: result.headers, json: reply ? reply(result.body) : result.body });
    }
    if (u.pathname.startsWith('/_vercel/')) { seen.pageCounter++; return route.fulfill({ contentType: 'text/javascript', body: '' }); }
    if (u.origin === portfolio && standIn) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Portfolio stand-in</title><a id="go">go</a>' });
    if (u.origin === site || u.origin === portfolio) {
      const file = fileFor(u.origin === site ? root : portfolioRoot, u.pathname);
      return file ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: 'missing ' + u.pathname });
    }
    if (u.hostname === 'www.googletagmanager.com') { seen.analytics.push('gtag'); return route.fulfill({ contentType: 'text/javascript', body: '' }); }
    if (u.hostname.endsWith('workers.dev')) { seen.alerts.push(JSON.parse(req.postData())); return route.fulfill({ status: 204 }); }
    if (/(^|\.)(youtube|youtube-nocookie|ytimg)\.com$/.test(u.hostname)) { seen.video.push(u.hostname); return route.fulfill({ contentType: 'text/html', body: '' }); }
    seen.unexpected.push(u.href);
    return route.abort();
  });
  const open = async () => {
    const page = await context.newPage();
    page.setDefaultTimeout(15000); // Three engines may share this machine.
    page.on('pageerror', e => seen.errors.push(String(e)));
    return page;
  };
  const page = await open();
  // Follow a link the way a visitor would, so the browser supplies the referrer. A server redirect
  // is resolved here first: Playwright would send a redirected request to the real site.
  const from = async (origin, href) => {
    const target = new URL(href), rule = redirected(target);
    const to = rule ? site + rule + target.hash : href;
    await page.goto(origin + '/', { referer: 'https://www.google.com/' });
    await page.evaluate(href => { const a = document.body.appendChild(document.createElement('a')); a.href = href; a.click(); }, to);
    await page.waitForURL(url => url.origin === site && url.pathname !== '/');
    await page.waitForLoadState('load');
  };
  // Click one of the page's own links and wait for the page it leads to.
  const follow = async (tab, link) => {
    const node = typeof link === 'string' ? tab.locator(link).first() : link;
    // Read what a click would really use, after the page has had its last word on the address.
    const href = await node.evaluate(a => { a.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); a.removeAttribute('target'); return a.href; });
    const rule = redirected(new URL(href)), to = rule ? site + rule + new URL(href).hash : href;
    if (rule) await node.evaluate((a, to) => { a.setAttribute('data-redirected', ''); a.href = to; }, to);
    await Promise.all([tab.waitForURL(url => url.origin + url.pathname === new URL(to).origin + new URL(to).pathname), node.evaluate(a => a.click())]);
    await tab.waitForLoadState('load');
    return new URL(tab.url());
  };
  const events = (tab = page) => tab.evaluate(() => (window.dataLayer || []).map(a => [...a]).filter(a => a[0] === 'event').map(([, name, data]) => ({ name, ...data })));
  return { page, context, service, seen, state, from, follow, events, open };
}

export async function fillBrief(page, extra = {}) {
  const f = name => page.locator('#film-brief-form [name="' + name + '"]');
  await f('name').fill('Synthetic Buyer');
  await f('email').fill('buyer@example.test');
  await f('subject').fill('Resort launch');
  await f('message').fill('A thirty second cinema spot and two verticals for a spring launch.');
  for (const [name, value] of Object.entries(extra)) {
    if (['service', 'budget', 'approver'].includes(name)) await f(name).selectOption(value);
    else await f(name).fill(value);
  }
}
export async function fillPartner(page) {
  const f = name => page.locator('#partnership-form [name="' + name + '"]');
  await f('name').fill('Synthetic Partner'); await f('location').fill('Doha');
  await f('contact').fill('+974 5550 0100'); await f('role').selectOption('first');
  await f('interest').fill('A Malayalam feature'); await f('consent').check();
}
