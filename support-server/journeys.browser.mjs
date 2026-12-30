// The film desk and partnership journeys, end to end, against the in-memory service.
// browser-harness.mjs answers every request. No live form, mail, analytics, alert or video host is reached.
// PLAYWRIGHT_MODULE may name a local module. TEST_ENGINES chooses chromium, firefox or webkit.
import assert from 'node:assert/strict';
import { launch, visit as open, fillBrief, fillPartner, adminKey, site, portfolio } from './browser-harness.mjs';
// These journeys only need the portfolio as a place to arrive from. privacy.browser.mjs uses the real one.
const visit = (browser, options) => open(browser, { standIn: true, ...options });

const engines = (process.env.TEST_ENGINES || 'chromium').split(',');
for (const engine of engines) {
  const { browser, close } = await launch(engine);
  try {
    // 1. Google → portfolio → a brief. The record keeps the channel and the page that sent it.
    {
      const { page, seen, service, from, events, context } = await visit(browser);
      await from(portfolio, site + '/contact/?type=film&source=achu-commercials&utm_source=google&utm_medium=referral&utm_campaign=brand_films#project');
      assert.equal(new URL(page.url()).pathname, '/film-making/brief/', 'the live portfolio link reaches the film desk');
      assert.equal(new URL(page.url()).hash, '#project');
      assert.equal(await page.locator('[name=service]').inputValue(), 'brand-films');
      assert.doesNotMatch(await page.locator('main').innerText(), /ticket|software version/i);
      await page.locator('#film-brief-form button[type=submit]').click();
      assert.equal(seen.posts.length, 0, 'an empty brief is never sent');
      await fillBrief(page, { timing: 'Mid March', company: 'Example Agency, Dubai', budget: 'range', range: 'AED, to be confirmed', approver: 'client' });
      await page.locator('#film-brief-form button[type=submit]').click();
      await page.locator('.ticket-receipt h2').waitFor();
      const receipt = await page.locator('.ticket-receipt').innerText();
      assert.match(receipt, /Brief received[^]*Your brief is saved[^]*RL-[A-F0-9]{16}[^]*We sent a confirmation email to buyer@example\.test\.[^]*get back to you[^]*\+91 94471 27173/);
      assert.doesNotMatch(receipt, /ticket|within \d|\d+ hours/i);
      const [{ path: endpoint, body }] = seen.posts;
      assert.equal(endpoint, '/api/support/tickets');
      assert.deepEqual([body.category, body.source, body.campaign], ['film', 'google', 'achu-commercials']);
      assert.equal(body.message, 'A thirty second cinema spot and two verticals for a spring launch.\n\nFrom the form\n' +
        'Service: Commercial or brand film\nCompany: Example Agency, Dubai\nNeeded by: Mid March\n' +
        'Budget: Range set, not yet approved · AED, to be confirmed\nApproval: My client approves');
      const [mail] = service.mail;
      assert.deepEqual([mail.kind, mail.category, mail.to], ['confirmation', 'film', 'buyer@example.test']);
      const sent = await events();
      assert.deepEqual(sent.filter(e => e.name === 'generate_lead').map(e => [e.inquiry_type, e.brief_source, e.brief_campaign]), [['film', 'google', 'achu-commercials']]);
      assert.equal(sent.filter(e => e.name === 'brief_start').length, 1);
      assert.doesNotMatch(JSON.stringify(sent), /buyer@|Synthetic|Resort|AED|March/);
      assert.deepEqual([seen.errors, seen.unexpected], [[], []]);
      await context.close();
    }
    // 2. A lost reply. Sending again never creates a second brief, and nothing typed is lost.
    {
      const { page, seen, service, state, context } = await visit(browser, { width: 390 });
      await page.goto(site + '/film-making/brief/?source=finishing');
      assert.equal(await page.locator('[name=service]').inputValue(), 'finishing');
      await fillBrief(page);
      state.loseNextReply = true;
      await page.locator('#film-brief-form button[type=submit]').click();
      await page.locator('.ticket-error').filter({ hasText: 'Nothing is lost' }).waitFor();
      assert.equal(await page.locator('[name=subject]').inputValue(), 'Resort launch');
      await page.locator('#film-brief-form button[type=submit]').click();
      await page.locator('.ticket-receipt h2').waitFor();
      assert.equal(seen.posts.length, 2);
      assert.equal(seen.posts[0].body.requestId, seen.posts[1].body.requestId);
      assert.equal((await service.db.query('tickets')).length, 1);
      assert.equal(service.mail.length, 1);
      assert.equal(service.mail[0].category, 'vfx');
      assert.match(seen.posts[1].body.message, /From the form\nService: Colour grading or VFX$/);
      await page.locator('.ticket-again').click();
      assert.equal(await page.locator('[name=subject]').inputValue(), '');
      assert.equal(await page.evaluate(() => document.activeElement.name), 'service');
      assert.deepEqual(seen.errors, []);
      await context.close();
    }
    // 3. If a host ignores the redirect rules, the software page itself forwards an old film link.
    {
      const { page, seen, context } = await visit(browser);
      await page.goto(site + '/contact/?type=vfx&source=finishing&counts=off');
      await page.waitForURL('**/film-making/brief/**');
      assert.equal(new URL(page.url()).search, '?type=vfx&source=finishing&counts=off');
      await fillBrief(page);
      await page.locator('#film-brief-form button[type=submit]').click();
      await page.locator('.ticket-receipt h2').waitFor();
      assert.equal(seen.posts[0].body.source, undefined, 'a declined visit sends no channel');
      assert.deepEqual(seen.analytics, []);
      await page.goto(site + '/contact/?type=support');
      const options = await page.locator('[name=category] option').allInnerTexts();
      assert.deepEqual(options, ['Software support', 'Product demo', 'Custom software development', 'General inquiry']);
      assert.equal(await page.locator('[name=category]').inputValue(), 'support');
      await context.close();
    }
    // 4. Google → studio homepage → partnership page. One view, one start, the right channel, one private record.
    {
      const { page, seen, service, context } = await visit(browser);
      await page.goto(site + '/', { referer: 'https://www.google.com/' });
      await page.locator('.home-index a[href="/film-making/partnerships/"]').click();
      await page.waitForURL('**/film-making/partnerships/');
      await page.reload();
      await fillPartner(page);
      await page.locator('a[data-action=whatsapp]').first().evaluate(a => { a.addEventListener('click', e => e.preventDefault()); a.click(); a.click(); });
      await page.locator('#partnership-form button').click();
      await page.locator('#receipt').filter({ hasText: 'FP-' }).waitFor();
      assert.match(await page.locator('#receipt').innerText(), /We’ll reply by phone, the way you chose\. No automatic email is sent/);
      assert.equal(seen.posts.at(-1).body.source, 'google');
      const count = event => ({ site: 'studio', source: 'google', event });
      assert.deepEqual(seen.counts, [count('views'), count('starts'), count('whatsapp')]);
      const [{ data }] = await service.db.query('filmMetrics');
      assert.deepEqual([data.views, data.starts, data.whatsapp, data.calls], [1, 1, 1, 0]);
      assert.deepEqual(seen.analytics, ['gtag'], 'only the homepage loads Google Analytics');
      assert.deepEqual([seen.errors, seen.unexpected], [[], []]);
      // The private register shows the lead with its expiry and the new stage.
      const session = await service.request('POST', '/session', { body: { key: adminKey } });
      const { body } = await service.request('GET', '/admin/outcomes', { headers: { cookie: session.headers['set-cookie'].split(';')[0] } });
      assert.equal(body.rows[0].source, 'google');
      assert.match(body.rows[0].expiresOn, /^20\d\d-\d\d-\d\d$/);
      await context.close();
    }
    // 5. Automation, declined visits and private signals leave no trace anywhere.
    for (const options of [{ webdriver: true }, { init: () => localStorage.setItem('rl-visit-alerts-opt-out', '1') },
      { init: () => Object.defineProperty(navigator, 'globalPrivacyControl', { value: true }) }]) {
      const { page, seen, context } = await visit(browser, options);
      for (const route of ['/', '/film-making/ad-films/', '/film-making/partnerships/', '/film-making/brief/']) await page.goto(site + route);
      await page.waitForTimeout(150);
      assert.deepEqual([seen.analytics, seen.alerts, seen.counts, seen.pageCounter], [[], [], [], 0], JSON.stringify(Object.keys(options)));
      await context.close();
    }
    // 6. Watching: one click from the homepage, over a film's details, and nothing loads before that click.
    {
      const { page, seen, events, context } = await visit(browser);
      await page.goto(site + '/');
      assert.deepEqual(seen.video, []);
      await page.locator('.cinema-actions [data-watch]').click();
      assert.match(await page.locator('dialog.watch iframe').getAttribute('src'), /^https:\/\/www\.youtube-nocookie\.com\/embed\/Ru5KXsxRIRk\?autoplay=1/);
      await page.keyboard.press('Escape');
      await page.locator('dialog.watch iframe').waitFor({ state: 'detached' }); // Closing stops the film.
      assert(await page.evaluate(() => document.activeElement.matches('.cinema-actions [data-watch]')));
      const sent = await events();
      assert(sent.some(e => e.name === 'film_watch' && e.video === 'Ru5KXsxRIRk'));
      assert(!sent.some(e => e.name === 'outbound_click'), 'a film in place is not an exit');
      await page.locator('.film-title').click();
      assert.match(await page.locator('.film-detail').innerText(), /Trailer[^]*Watch on Prime Video/);
      await page.locator('.film-detail [data-watch]').click();
      await page.locator('dialog.watch button').click();
      await page.locator('dialog.watch iframe').waitFor({ state: 'detached' });
      assert(await page.locator('.film-detail').evaluate(d => d.open));
      await page.goto(site + '/#affiliate');
      await page.waitForURL('**/software-lab/help/#affiliate');
      assert.deepEqual([seen.errors, seen.unexpected], [[], []]);
      await context.close();
    }
    // 7. The receipt says what happened to the email, and nothing more, for everything the service can report.
    for (const [name, options, expected] of [
      ['accepted', {}, /We sent a confirmation email to buyer@example\.test\./],
      ['not set up', { configured: false }, /waiting to be sent\. Please keep this reference in case it doesn’t arrive\./],
      ['rate limited', { send: async () => { throw Object.assign(Error(), { retryable: true }); } }, /waiting to be sent\. Please keep this reference/],
      ['timed out', { send: async () => { throw Object.assign(Error(), { uncertain: true }); } }, /couldn’t tell whether your confirmation email[^]*Please keep this reference\./],
      ['refused', { send: async () => { throw Error(); } }, /couldn’t send a confirmation email to buyer@example\.test\. Please keep this reference, and check that the address is right\./],
      ['switched off', { reply: body => ({ ...body, emailStatus: 'disabled' }) }, /Confirmation emails are switched off at the moment\. Please keep this reference\./],
      ['a status added later', { reply: body => ({ ...body, emailStatus: 'something-new' }) }, /^Please keep this reference\.$/]
    ]) {
      const { page, seen, service, context } = await visit(browser, options);
      await page.goto(site + '/film-making/brief/?service=brand-films');
      assert.match(await page.locator('.desk-next').innerText(), /says whether a confirmation email went out/);
      await fillBrief(page);
      await page.locator('#film-brief-form button[type=submit]').click();
      await page.locator('.ticket-receipt h2').waitFor();
      const notice = await page.locator('.ticket-notice').innerText();
      assert.match(notice, expected, name);
      if (name !== 'accepted') assert.doesNotMatch(notice, /we sent/i, name);
      assert.match(await page.locator('.ticket-receipt').innerText(), /Your brief is saved[^]*RL-[A-F0-9]{16}/, name + ' still shows the reference');
      assert.equal((await service.db.query('tickets')).length, 1, name);
      assert.deepEqual([seen.errors, seen.unexpected], [[], []], name);
      await context.close();
    }
    // 8. A filmmaker's first click from the homepage opens a brief. Software and general help stay one click away.
    {
      const { page, seen, follow, events, context } = await visit(browser, { width: 390 });
      await page.goto(site + '/');
      const button = page.locator('.cinema-header .cinema-contact');
      assert(await button.isVisible()); assert.match(await button.innerText(), /Send a brief/);
      assert.equal((await follow(page, button)).pathname, '/film-making/brief/');
      await page.locator('#film-brief-form').waitFor();
      await page.goto(site + '/contact/');
      const order = await page.evaluate(() => ['.contact-lead', '#project'].map(s => document.querySelector(s).getBoundingClientRect().top));
      assert(order[0] < order[1] && order[0] < 420, 'film work leads, near the top of a phone: ' + order);
      assert.equal(await page.locator('[name=category]').inputValue(), 'general');
      await page.locator('.contact-routes a[href="#project"]').click();
      await page.waitForFunction(() => { const top = document.querySelector('#project').getBoundingClientRect().top; return top > -5 && top < 200; });
      await page.goto(site + '/software-lab/help/');
      await page.locator('#menu-toggle').click();
      const help = page.locator('.btn-nav');
      await help.evaluate(a => { a.addEventListener('click', e => e.preventDefault(), { once: true }); a.click(); });
      assert.deepEqual((await events()).filter(e => e.name === 'cta_click').map(e => e.cta_name), ['help_contact'], 'reported as the help page, not a product');
      const landed = await follow(page, help);
      assert.equal(landed.pathname + landed.search + landed.hash, '/contact/?type=support#project');
      assert.deepEqual([await page.locator('[name=category]').inputValue(), await page.locator('[name=product]').inputValue()], ['support', ''], 'support, with no product chosen for them');
      // An affiliate link shared before this change still lands on a page that promises nothing unconfirmed.
      await page.goto(site + '/#affiliate');
      await page.waitForURL('**/software-lab/help/#affiliate');
      const text = await page.locator('#affiliate').innerText();
      assert.match(text, /Referral enquiries/); assert.doesNotMatch(text, /%|payout|dashboard|recurring/i);
      await follow(page, '[data-cta=help_referral_enquiry]');
      assert.equal(await page.locator('[name=category]').inputValue(), 'general');
      assert.deepEqual([seen.errors, seen.unexpected], [[], []]);
      await context.close();
    }
    // 9. An old homepage address is one visit: one alert, one page view, and the channel that began it.
    for (const [old, page_, alerts] of [['/#contact', '/contact/', 1], ['/#software', '/software-lab/', 1], ['/#affiliate', '/software-lab/help/', 0], ['/contact/?type=vfx', '/film-making/brief/', 0]]) {
      const { page, seen, context } = await visit(browser);
      await page.goto(site + old, { referer: 'https://www.google.com/' });
      await page.waitForURL(url => url.pathname === page_); await page.waitForLoadState('load'); await page.waitForTimeout(150);
      assert.deepEqual(seen.alerts, alerts ? [{ path: page_, firstInTab: true }] : [], old);
      assert.deepEqual([seen.analytics.length, seen.pageCounter], [1, 1], old + ' counts once');
      assert.equal(await page.evaluate(() => window.rlVisit.current()), 'google', old);
      // Software Lab has always shown HeyLipi's screenshot from HeyLipi's own site.
      assert.deepEqual([seen.errors, seen.unexpected.filter(url => !url.startsWith('https://www.heylipi.com/screenshots/'))], [[], []]);
      await context.close();
    }
    // 10. The privacy note says what loads from YouTube, and it is true on each page.
    {
      const { page, seen, context } = await visit(browser);
      const note = async () => { await page.waitForTimeout(150); return page.locator('details[aria-label="Traffic privacy"] p').textContent(); };
      await page.goto(site + '/film-making/ad-films/');
      assert.match(await note(), /The film pictures on this page load from YouTube’s image server\. YouTube’s player loads only when you press play\. The box below does not change that\./);
      assert.deepEqual([...new Set(seen.video)], ['i.ytimg.com']);
      for (const path of ['/', '/film-making/', '/film-making/vichithram/']) {
        seen.video.length = 0; await page.goto(site + path);
        assert.match(await note(), /Nothing loads from YouTube until you press play\./, path);
        await page.evaluate(() => scrollTo(0, document.body.scrollHeight)); await page.waitForTimeout(150);
        assert.deepEqual(seen.video, [], path);
      }
      await page.goto(site + '/film-making/partnerships/');
      assert.match(await page.locator('.video-note').innerText(), /Nothing loads from YouTube until you press play\./);
      assert.match(await page.locator('#saved-source').innerText(), /we save that word with your name and enquiry/);
      assert(await page.evaluate(() => document.querySelector('#saved-source').getBoundingClientRect().bottom <= document.querySelector('[name=consent]').getBoundingClientRect().top), 'read before consent');
      assert.deepEqual(seen.video, []);
      await page.goto(site + '/about/'); assert.doesNotMatch(await note(), /YouTube/);
      await page.goto(site + '/film-making/brief/'); assert.match(await page.locator('#ticket-privacy').innerText(), /we save that word with your brief\. Turn off traffic reporting at the foot of this page to leave it out/);
      await context.close();
    }
    // 11. With scripts off, every route still works.
    {
      const { page, context } = await visit(browser, { js: false });
      await page.goto(site + '/film-making/brief/');
      assert.match(await page.locator('#project').innerText(), /contact@renderlogic\.in[^]*\+91 94471 27173/);
      await page.goto(site + '/');
      assert.equal(await page.locator('.cinema-actions [data-watch]').getAttribute('href'), 'https://www.youtube.com/watch?v=Ru5KXsxRIRk');
      await context.close();
    }
    console.log('PASS', engine, 'briefs, retries, old links, partnerships, counting, opt-outs, viewing, email receipts, contact routes, old addresses, video notes and script-free pages');
  } finally { await close(); }
}
