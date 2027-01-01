// PLAYWRIGHT_MODULE may name a local module. All destinations are intercepted.
// This test uses synthetic contacts, an isolated browser and an in-memory server.
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { launch } from './browser-harness.mjs';
const { createService, adminKey } = createRequire(import.meta.url)('./fixture.cjs');
const site = 'https://www.renderlogic.in';
const root = path.resolve(import.meta.dirname, '..');

async function verify(engine, width) {
  const { browser, close } = await launch(engine);
  const { request, mail, db } = createService({ configured: true });
  const gate = 'stats/queueGate';
  await db.commit([
    { path: gate, version: null, data: { source: 'vercel' } },
    { path: 'stats/queue', version: null, data: { at: Date.now() } },
  ]);
  const failures = [];
  try {
    const context = await browser.newContext({ viewport: { width, height: 820 }, serviceWorkers: 'block' });
    const fixture = await request('POST', '/tickets', { body: {
      category: 'film', source: 'google', campaign: 'brand_films', requestId: crypto.randomUUID(),
      name: 'Browser fixture', subject: 'Production enquiry', email: 'test@example.test', message: 'Synthetic message.',
    } });
    const fp = await request('POST', '/partnerships', { body: {
      name: 'Fake Partner', requestId: crypto.randomUUID(), method: 'email', contact: 'partner@example.test',
      location: 'Kochi', role: 'producer', interest: 'Testing investments', consent: true,
    } });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', e => failures.push(String(e)));
    await context.route('**/*', async route => {
      const req = route.request();
      const u = new URL(req.url());
      if (u.origin === site && u.pathname.startsWith('/api/support/')) {
        const headers = { ...await req.allHeaders(), host: u.host };
        // WebKit's synthetic routing layer can omit the cookie header on intercepted requests.
        if (engine === 'webkit' && !headers.cookie)
          headers.cookie = (await context.cookies(site)).map(c => c.name + '=' + c.value).join('; ');
        const result = await request(req.method(), u.pathname.slice(12) + u.search, {
          headers, body: req.postData(),
        });
        if (engine === 'webkit' && result.headers['set-cookie']) {
          const [name, value] = result.headers['set-cookie'].split(';')[0].split('=');
          if (value) await context.addCookies([{ name, value, url: site, secure: true, httpOnly: true, sameSite: 'Strict' }]);
          else await context.clearCookies();
        }
        return route.fulfill({ status: result.status, headers: result.headers, json: result.body });
      }
      if (u.origin === site && (u.pathname.startsWith('/admin/support/') || u.pathname.startsWith('/assets/'))) {
        return route.fulfill({ path: path.join(root, u.pathname, u.pathname.endsWith('/') ? 'index.html' : '') });
      }
      failures.push('unexpected destination ' + u.pathname);
      return route.abort();
    });
    await page.goto(site + '/admin/support/');
    const loc = s => page.locator(s);
    const outcome = name => loc('#outcome-editor [name="' + name + '"]');
    const fit = async () => assert(await loc('#outcomes').evaluate(n => n.scrollWidth <= n.clientWidth + 2));
    await loc('#key').fill(adminKey);
    await loc('#login button').click();
    await loc('#rows button').first().waitFor();
    await loc('#open-outcomes').click();
    await loc('#outcome-rows button').waitFor();
    await loc('#outcome-health').filter({ hasText: 'Vercel primary' }).waitFor();
    await fit();
    assert.match(await loc('#outcome-rows').textContent(), new RegExp(fixture.body.id));
    assert.doesNotMatch(await loc('#outcome-rows').textContent(), /Fake Partner|example.test/);
    await loc('#outcome-source').selectOption('google');
    await loc('#outcome-campaign').selectOption('brand_films');
    await loc('#outcome-rows button').click();
    await fit();
    await loc('#priority-details summary').click();
    const grades = loc('#priority-fields select');
    assert.equal(await grades.count(), 6);
    for (let i = 0; i < 6; i++) await grades.nth(i).selectOption(i === 4 ? '1' : '2');
    assert.match(await loc('#priority-value').innerText(), /84\/100/);
    assert.match(await loc('#priority-explanation').innerText(), /Capped/);
    await grades.nth(4).selectOption('2');
    assert.match(await loc('#priority-value').innerText(), /100\/100/);
    await fit();
    await outcome('owner').selectOption('dots');
    await outcome('alias').fill('s-d01-01');
    await outcome('action').selectOption('verify');
    await outcome('due').fill('2020-03-01');
    await outcome('stage').selectOption('brief');
    await loc('#save-outcome').click();
    await loc('#outcome-rows button').filter({ hasText: 'S-D01-01' }).waitFor();
    await loc('#outcome-filter').selectOption('priority');
    assert.match(await loc('#outcome-rows').textContent(), /100\/100/);
    assert.match(await loc('#outcome-rows').textContent(), /Overdue/);
    await loc('#outcome-filter').selectOption('');
    assert.match(await loc('#outcome-totals').textContent(), /Usable brief received10/);
    await loc('#outcome-period').selectOption('fixed');
    assert.match(await loc('#outcome-totals').textContent(), /Usable brief received00/);
    await loc('#close-outcomes').click();
    await db.commit([{ ...(await db.read(gate)), data: { source: 'github' } }]);
    await loc('#open-partnerships').click();
    await loc('#lead-list button').waitFor();
    // Guide and homepage contacts have their own line, apart from the partnership pages.
    await loc('#film-metrics-portfolio').filter({ hasText: 'Producer guides · 0 views' }).waitFor();
    assert.match(await loc('#film-metrics-portfolio').textContent(), /Portfolio homepage · 0 WhatsApp clicks · 0 email clicks/);
    assert.doesNotMatch(await loc('#film-metrics').textContent(), /guide|homepage/i);
    await loc('#open-outcomes').click();
    await loc('#outcome-rows button').waitFor();
    await loc('#outcome-health').filter({ hasText: 'GitHub backup' }).waitFor();
    assert.match(await loc('#outcome-rows').textContent(), new RegExp(fp.body.id));
    await loc('#outcome-rows button').click();
    assert.match(await loc('#outcome-history').textContent(), /Deleted automatically · 20\d\d-\d\d-\d\d unless the stage or source changes/);
    assert.equal(await outcome('stage').locator('option[value=diligence]').textContent(), 'In due diligence');
    assert.equal(await outcome('owner').locator('option[value=dots]').textContent(), 'Machan (Dots)');
    assert.equal(await loc('#outcome-filter option[value=expiring]').count(), 1);
    await outcome('stage').selectOption('signed');
    await outcome('confirmed').waitFor();
    await loc('#save-outcome').click();
    assert(await loc('#outcome-editor').isVisible());
    await outcome('confirmed').check();
    await loc('#save-outcome').click();
    await loc('#outcome-rows button').filter({ hasText: 'Commitment signed' }).waitFor();
    await loc('#close-outcomes').click();
    await loc('#add-lead').click();
    const log = key => loc('#new-lead [name="' + key + '"]');
    await log('category').selectOption('vfx');
    await log('name').fill('Manual contact');
    await log('location').fill('Test region');
    await log('contact').fill('+15550100020');
    await log('role').selectOption('other');
    await log('interest').fill('New VFX enquiry');
    await log('consent').check();
    await loc('#save-intake').click();
    await loc('#lead-list button').filter({ hasText: 'Manual contact' }).waitFor();
    assert.equal(await loc('#lead-enquiries').textContent(), '1');
    await loc('#open-outcomes').click();
    await loc('#outcome-kind').selectOption('vfx');
    await loc('#outcome-rows button').filter({ hasText: 'Colour and VFX' }).waitFor();
    await loc('#close-outcomes').click();
    await loc('#logout').click();
    await loc('#key').waitFor();
    assert.equal(await loc('#outcome-rows').textContent(), '');
    assert.equal(await loc('#lead-list').textContent(), '');
    assert.equal(mail.length, 2);
    assert.deepEqual(failures, []);
    console.log('PASS', engine, width, 'private outcomes, consent, status isolation and logout');
  } catch (error) {
    console.error(engine, width, failures);
    throw error;
  } finally { await close(); }
}
for (const [engine, width] of [['chromium', 320], ['chromium', 1440], ['firefox', 1440], ['webkit', 390]]) {
  if (!process.env.TEST_ENGINES || process.env.TEST_ENGINES.split(',').includes(engine)) await verify(engine, width);
}
