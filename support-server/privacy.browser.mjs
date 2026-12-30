// Consent and attribution across both real sites. Each case began as a failure or a promise in the
// 30 December 2026 review. Run it like journeys.browser.mjs. Nothing leaves this machine.
import assert from 'node:assert/strict';
import { launch, visit, fillBrief, fillPartner, site, portfolio } from './browser-harness.mjs';

const optKey = 'rl-visit-alerts-opt-out';
const partner = site + '/film-making/partnerships/', brief = site + '/film-making/brief/', ads = site + '/film-making/ad-films/';
const google = { referer: 'https://www.google.com/' };
const boxes = tab => tab.locator('[data-privacy]').evaluateAll(list => list.map(b => b.checked));
const settle = tab => tab.waitForTimeout(180);
const nothing = seen => assert.deepEqual([seen.counts, seen.alerts, seen.analytics, seen.pageCounter], [[], [], [], 0]);
// Every link that leads to either site, as the browser would open it.
const links = tab => tab.evaluate(hosts => [...document.links].filter(a => hosts.includes(a.hostname) && a.pathname.endsWith('/'))
  .map(a => ({ href: a.href, away: a.hostname !== location.hostname, policy: a.referrerPolicy, jump: a.pathname === location.pathname && !!a.hash })),
  ['www.renderlogic.in', 'www.achuvijayan.com']);
async function allPrivate(tab, { visitOnly = false } = {}) {
  assert.deepEqual([...new Set(await boxes(tab))], [true], 'the box shows the choice on ' + tab.url());
  assert.doesNotMatch(new URL(tab.url()).search, /utm_/, 'no campaign tag stays in the address');
  for (const { href, away, policy } of await links(tab)) {
    const query = new URL(href).searchParams;
    for (const key of query.keys()) assert(!/^(utm_.*|source)$/.test(key), tab.url() + ' still tags ' + href);
    if (away || visitOnly) assert.equal(query.get('counts'), 'off', tab.url() + ' → ' + href);
    if (away) assert.equal(policy, 'no-referrer', href);
  }
}
// Move every open page and every later one forward, without letting any timer run.
const shift = ms => { const before = Date.now; Date.now = () => before() + ms; };
async function later(context, minutes) {
  await context.addInitScript(shift, minutes * 60000);
  for (const tab of context.pages()) await tab.evaluate(shift, minutes * 60000);
}
const tap = (tab, selector) => tab.locator(selector).first().evaluate(a => { a.addEventListener('click', e => e.preventDefault(), { once: true }); a.click(); });
const sendPartner = async tab => { await fillPartner(tab); await tab.locator('#partnership-form button').click(); await tab.locator('#receipt').filter({ hasText: 'FP-' }).waitFor(); };
const sendBrief = async tab => { await tab.locator('#film-brief-form button[type=submit]').click(); await tab.locator('.ticket-receipt h2').waitFor(); };

const cases = {
  async 'counts=off lasts through Producer guides, every guide, Back, Forward and a private enquiry'(browser) {
    const { page, context, seen, follow, service } = await visit(browser);
    await page.goto(portfolio + '/film-partnerships/?counts=off&utm_source=google', google);
    await allPrivate(page, { visitOnly: true });
    await page.evaluate(() => { window.stillHere = true; });
    await page.locator('a[href*="#reading"]').first().click(); // The reported failure.
    await settle(page);
    assert.equal(page.url(), portfolio + '/film-partnerships/?counts=off#reading');
    assert(await page.evaluate(() => window.stillHere), 'a jump within the page never reloads it');
    await follow(page, 'a[href*="first-malayalam-film/"]');
    await allPrivate(page, { visitOnly: true });
    await page.goBack({ waitUntil: 'load' }); await allPrivate(page, { visitOnly: true });
    await page.goForward({ waitUntil: 'load' }); await allPrivate(page, { visitOnly: true });
    await tap(page, 'a[data-action=calls]');
    await follow(page, '.pill-primary[data-studio]');
    await tap(page, 'a[data-action=whatsapp]');
    const studio = await follow(page, 'a[data-enquiry]');
    assert.equal(studio.href, partner + '?counts=off#enquiry');
    await allPrivate(page, { visitOnly: true });
    await sendPartner(page); await settle(page);
    assert.deepEqual(seen.posts.map(p => p.body.source), ['unknown'], 'the enquiry still works and says nothing about the visit');
    assert.equal((await service.db.query('partnerships'))[0].data.source, 'unknown');
    await follow(page, 'a[href*="achuvijayan.com/film-partnerships/"]');
    await allPrivate(page, { visitOnly: true });
    nothing(seen); assert.deepEqual([seen.errors, seen.unexpected], [[], []]);
    await context.close();
  },
  async 'counts=off crosses from the ad page to the portfolio and back into a brief'(browser) {
    const { page, context, seen, follow } = await visit(browser);
    await page.goto(ads + '?counts=off&utm_source=google&utm_campaign=brand_films', google);
    await allPrivate(page, { visitOnly: true });
    const home = await follow(page, 'a[data-cta=ad_director_portfolio]'); // The reported failure.
    assert.equal(home.href, portfolio + '/?counts=off#commercials');
    await allPrivate(page, { visitOnly: true });
    await tap(page, '.contact-bottom a[href^="mailto:"]'); await tap(page, 'a[href^="https://wa.me/"]');
    // An address that loses the setting, and a reload, change nothing in this tab.
    await page.evaluate(() => history.replaceState(null, '', '/'));
    await page.reload({ waitUntil: 'load' }); await allPrivate(page, { visitOnly: true });
    await page.goBack({ waitUntil: 'load' }); await allPrivate(page, { visitOnly: true });
    await follow(page, '.bar .pill');
    assert.equal(page.url(), brief + '?service=brand-films&counts=off#project');
    assert.equal(await page.locator('[name=service]').inputValue(), 'brand-films', 'the service survives, because it is not a tracking tag');
    await fillBrief(page); await sendBrief(page);
    const { body } = seen.posts[0];
    assert.deepEqual([body.category, 'source' in body, 'campaign' in body], ['film', false, false]);
    nothing(seen); assert.deepEqual([seen.errors, seen.unexpected], [[], []]);
    await context.close();
  },
  async 'off wins over a repeated on, on both sites, and leaves one clear setting'(browser) {
    for (const query of ['?counts=on&counts=off', '?counts=off&counts=on&utm_source=google']) {
      const { page, context, seen, follow } = await visit(browser);
      await page.goto(ads + query, google);
      assert.equal(page.url(), ads + '?counts=off'); await allPrivate(page, { visitOnly: true });
      const home = await follow(page, 'a[data-cta=ad_director_portfolio]');
      assert.equal(home.href, portfolio + '/?counts=off#commercials');
      await page.goto(portfolio + '/film-partnerships/' + query, google); await allPrivate(page, { visitOnly: true });
      const enquiry = await follow(page, 'a[data-enquiry]');
      assert.equal(enquiry.href, partner + '?counts=off#enquiry'); await allPrivate(page, { visitOnly: true });
      await settle(page); nothing(seen);
      await context.close();
    }
  },
  async 'declining keeps the service someone chose, from every button on both sites'(browser) {
    const { page, context, seen, follow } = await visit(browser);
    const chosen = () => page.locator('[name=service]').inputValue();
    for (const [start, link, service] of [
      [ads, '[data-cta=ad_finishing_request]', 'finishing'], [ads, '[data-cta=ad_editing_request]', 'editing'], [ads, '[data-cta=ad_production_request]', 'brand-films'],
      [site + '/film-making/colour-grading-vfx/', '[data-cta=finishing_brief]', 'finishing'], [site + '/film-making/editing/', '[data-cta=editing_brief]', 'editing'],
      [portfolio + '/', 'a[data-brief][href*="service=brand-films"]', 'brand-films'], [portfolio + '/', 'a[data-brief][href*="type=vfx"]', 'finishing']
    ]) for (const off of [true, false]) {
      await context.clearCookies(); await page.goto(start + (off ? '?counts=off' : ''), off ? {} : google);
      if (!off) await page.evaluate(() => { sessionStorage.clear(); }), await page.goto(start, google);
      const to = await follow(page, link);
      assert.equal(to.pathname, '/film-making/brief/'); assert.equal(await chosen(), service, (off ? 'declined: ' : 'counted: ') + start + ' ' + link);
      if (off) { await allPrivate(page, { visitOnly: true }); assert.doesNotMatch(to.search, /source=/); }
    }
    assert.deepEqual([seen.errors, seen.unexpected], [[], []]);
    await context.close();
  },
  async 'a name typed before Request a call survives it, in every consent state'(browser) {
    for (const query of ['?counts=off&utm_source=google', '?utm_source=google', '?counts=on&counts=off', '']) {
      const { page, context } = await visit(browser);
      await page.goto(partner + query, google);
      await page.locator('[name=name]').fill('Half a name');
      await page.evaluate(() => { window.stillHere = true; });
      for (const jump of ['.bar .pill', '.paths a[href$="#enquiry"]', '.invitation .pill.primary']) {
        await page.locator(jump).first().click(); await settle(page);
        assert.equal(await page.locator('[name=name]').inputValue(), 'Half a name', query + ' ' + jump);
      }
      assert(await page.evaluate(() => window.stillHere && location.hash === '#enquiry'), query);
      await context.close();
    }
  },
  async 'Google to the ad page to the portfolio’s commercials stays Google, then ends on time in a late brief'(browser) {
    const { page, context, seen, follow } = await visit(browser);
    await page.goto(ads, google);
    const home = await follow(page, 'a[data-cta=ad_director_portfolio]');
    assert.equal(home.hash, '#commercials');
    await tap(page, '.contact-bottom a[href^="mailto:"]'); await settle(page);
    assert.deepEqual(seen.counts, [{ site: 'portfolio', source: 'google', event: 'homeEmails' }]);
    assert.deepEqual(seen.alerts.map(a => a.path), ['/'], 'one alert, from the portfolio');
    await follow(page, 'a[data-brief][href*="achu-commercials"]');
    await fillBrief(page, { timing: 'Late March' });
    assert.equal(await page.locator('[name=service]').inputValue(), 'brand-films');
    await later(context, 31); // Still typing half an hour later.
    await sendBrief(page);
    assert.deepEqual([seen.posts[0].body.source, seen.posts[0].body.campaign], ['unknown', 'achu-commercials']);
    assert.match(seen.posts[0].body.message, /Needed by: Late March/, 'nothing typed is lost');
    await context.close();
  },
  async 'ticking the box in a second partnership tab silences the first, and its enquiry carries no channel'(browser) {
    const { page: first, context, seen, open, service } = await visit(browser);
    await first.goto(partner + '?utm_source=google');
    const second = await open(); await second.goto(partner); await settle(second);
    assert.deepEqual(seen.counts.map(c => [c.event, c.source]), [['views', 'google'], ['views', 'unknown']]);
    seen.counts.length = 0;
    await second.locator('[data-privacy]').check(); // The reported failure.
    await first.waitForFunction(() => document.querySelector('[data-privacy]').checked);
    await allPrivate(first);
    assert.equal(await first.evaluate(() => sessionStorage.getItem('rl-entry-v1')), null);
    await sendPartner(first); await tap(first, 'a[data-action=whatsapp]'); await settle(first);
    assert.deepEqual(seen.counts, [], 'no form start, no tap');
    assert.deepEqual(seen.posts.map(p => p.body.source), ['unknown']);
    assert.equal((await service.db.query('partnerships')).length, 1);
    // Yes again: counting resumes in both tabs, and the forgotten channel does not come back.
    await second.locator('[data-privacy]').uncheck();
    await first.waitForFunction(() => !document.querySelector('[data-privacy]').checked);
    await tap(first, 'a[data-action=calls]'); await settle(first);
    assert.deepEqual(seen.counts, [{ site: 'studio', source: 'unknown', event: 'calls' }]);
    assert.deepEqual([seen.errors, seen.unexpected], [[], []]);
    await context.close();
  },
  async 'a half-written brief obeys a choice made in another tab, even before the browser has announced it'(browser) {
    for (const announced of [true, false]) {
      const { page, context, seen, open, events, state, service } = await visit(browser);
      await page.goto(brief + '?service=editing&source=achu-portfolio&utm_source=google&utm_campaign=brand_films');
      await fillBrief(page);
      assert((await events()).some(e => e.name === 'brief_start'));
      // Sent once while counting is allowed, but the reply is lost.
      state.loseNextReply = true;
      await page.locator('#film-brief-form button[type=submit]').click();
      await page.locator('.ticket-error').filter({ hasText: 'Nothing is lost' }).waitFor();
      assert.deepEqual([seen.posts[0].body.source, seen.posts[0].body.campaign], ['google', 'achu-portfolio']);
      if (announced) {
        const other = await open(); await other.goto(site + '/');
        await other.locator('details[aria-label="Traffic privacy"] summary').click();
        await other.locator('[data-privacy]').check();
        await page.waitForFunction(() => document.querySelector('[data-privacy]').checked);
      } else await page.evaluate(key => localStorage.setItem(key, '1'), optKey); // The same tab hears no event.
      assert.equal(await page.evaluate(() => window['ga-disable-G-XNH281S53R']), true, 'Google’s own switch is already off');
      assert.equal(await page.locator('[name=subject]').inputValue(), 'Resort launch', 'nothing typed is lost');
      const reported = await events();
      await sendBrief(page);
      const retry = seen.posts[1].body;
      assert.deepEqual(['source' in retry, 'campaign' in retry, retry.requestId], [false, false, seen.posts[0].body.requestId]);
      assert.equal((await service.db.query('tickets')).length, 1, 'still one brief');
      assert.deepEqual(await events(), reported, 'nothing more is reported after a no, not even the lead');
      assert.deepEqual([seen.errors, seen.unexpected], [[], []]);
      await context.close();
    }
  },
  async 'a page left open past 30 minutes reports, links and submits without its old channel'(browser) {
    const { page, context, seen, open, follow } = await visit(browser);
    await page.goto(portfolio + '/', google);
    const sourceOf = tab => tab.locator('a[data-brief]').first().evaluate(a => new URL(a.href).searchParams.get('utm_source'));
    const enquiry = await open(); await enquiry.goto(partner + '?utm_source=google');
    const form = await open(); await form.goto(brief + '?service=film&utm_source=google');
    await settle(form); seen.counts.length = 0;
    await later(context, 29);
    await tap(page, '.contact-bottom a[href^="mailto:"]');
    assert.equal(await sourceOf(page), 'google');
    await later(context, 2); // The reported failure. No timer, focus or storage event has fired.
    await tap(page, 'a[href^="https://wa.me/"]'); await settle(page);
    assert.deepEqual(seen.counts.map(c => [c.event, c.source]), [['homeEmails', 'google'], ['homeWhatsapp', 'unknown']]);
    assert.equal(await sourceOf(page), 'portfolio', 'the portfolio still takes credit for its own referral');
    await sendPartner(enquiry); assert.equal(seen.posts.at(-1).body.source, 'unknown');
    await fillBrief(form); await sendBrief(form);
    assert.deepEqual([seen.posts.at(-1).body.source, seen.posts.at(-1).body.campaign], ['unknown', 'film_making']);
    const arrived = await follow(page, 'a[data-brief][href*="achu-commercials"]');
    assert.deepEqual([arrived.searchParams.get('utm_source'), arrived.searchParams.get('utm_age')], ['portfolio', null]);
    await fillBrief(page); await sendBrief(page);
    assert.deepEqual([seen.posts.at(-1).body.source, seen.posts.at(-1).body.campaign], ['portfolio', 'achu-commercials']);
    assert.deepEqual([seen.errors, seen.unexpected], [[], []]);
    await context.close();
  },
  async 'an untouched page clears its own links when the 30 minutes end'(browser) {
    const { page, context } = await visit(browser, { clock: true });
    await page.goto(portfolio + '/film-partnerships/?utm_source=google');
    const tagged = () => page.locator('a[data-brief]').first().evaluate(a => new URL(a.href).searchParams.get('utm_source'));
    await context.clock.fastForward('29:00'); assert.equal(await tagged(), 'google');
    await context.clock.fastForward('01:05'); assert.equal(await tagged(), 'portfolio');
    await context.close();
  },
  async 'crossing between the sites neither loses nor extends the first channel'(browser) {
    for (const [onStudio, expected] of [[8, 'google'], [12, 'unknown']]) {
      const { page, context, seen, follow } = await visit(browser);
      await page.goto(portfolio + '/', google);
      await later(context, 20);
      const arrived = await follow(page, 'a[data-brief][href*="achu-commercials"]');
      assert.equal(arrived.pathname, '/film-making/brief/', 'the older portfolio link reaches the film desk');
      assert.deepEqual([arrived.searchParams.get('utm_source'), arrived.searchParams.get('utm_age')], ['google', '21']);
      await later(context, onStudio);
      await fillBrief(page); await sendBrief(page);
      assert.deepEqual([seen.posts[0].body.source, seen.posts[0].body.campaign], [expected, 'achu-commercials'], onStudio + ' minutes later');
      await context.close();
    }
  },
  async 'reloading or going back after 30 minutes never brings the old referrer to life'(browser) {
    const { page, context, seen, follow } = await visit(browser);
    await page.goto(portfolio + '/film-partnerships/', google); await settle(page);
    await follow(page, 'a[href*="creative-partner/"]'); await settle(page);
    assert.deepEqual(seen.counts.map(c => [c.event, c.source]), [['views', 'google'], ['guideViews', 'google']]);
    seen.counts.length = 0;
    await later(context, 31);
    await page.goBack({ waitUntil: 'load' }); await tap(page, 'a[data-action=whatsapp]'); await settle(page);
    await page.reload({ waitUntil: 'load' }); await tap(page, 'a[data-action=calls]'); await settle(page);
    assert(seen.counts.length >= 2 && seen.counts.every(c => c.source === 'unknown'), JSON.stringify(seen.counts));
    await context.close();
  },
  async 'a page restored whole by the Back button follows a choice made after it was left'(browser) {
    const { page, context, seen } = await visit(browser);
    await page.goto(partner + '?utm_source=google'); await settle(page); seen.counts.length = 0;
    await page.evaluate(key => { localStorage.setItem(key, '1'); dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); }, optKey);
    await allPrivate(page);
    await sendPartner(page); await settle(page);
    assert.deepEqual([seen.counts, seen.posts[0].body.source], [[], 'unknown']);
    await context.close();
  },
  async 'opting out never reloads a page or loses what was typed'(browser) {
    const { page, context } = await visit(browser);
    await page.goto(partner + '?utm_source=google&who=private');
    await page.locator('[name=interest]').fill('A half-written idea');
    for (const choice of [true, false]) {
      await page.locator('[data-privacy]').setChecked(choice);
      await page.locator('.bar .pill').click(); await settle(page);
      assert.equal(await page.locator('[name=interest]').inputValue(), 'A half-written idea');
    }
    assert.equal(page.url(), partner + '?who=private#enquiry');
    for (const { href, jump } of await links(page)) if (!jump) assert.doesNotMatch(href, /private/, 'a visitor’s own query is never passed on');
    await context.close();
  },
  async 'an ordinary visit is still credited once, from either site, all the way to the record'(browser) {
    const { page, context, seen, follow, service, events } = await visit(browser);
    await page.goto(ads, google);
    const home = await follow(page, 'a[data-cta=ad_director_portfolio]');
    assert.deepEqual([home.searchParams.get('utm_source'), home.searchParams.get('utm_age')], ['google', '1']);
    await follow(page, '.hero-actions a[href*="/film-partnerships/"]'); await page.reload({ waitUntil: 'load' });
    await follow(page, 'a[data-enquiry]');
    await sendPartner(page); await settle(page);
    assert.deepEqual(seen.counts, [{ site: 'portfolio', source: 'google', event: 'views' }, { site: 'studio', source: 'google', event: 'views' }, { site: 'studio', source: 'google', event: 'starts' }]);
    assert.equal(seen.posts[0].body.source, 'google');
    const [{ data }] = await service.db.query('partnerships');
    assert.deepEqual([data.source, data.websiteSource], ['google', 'google']);
    await follow(page, 'a[href*="/film-making/brief/"]');
    await fillBrief(page, { service: 'finishing' }); await sendBrief(page);
    assert.deepEqual([seen.posts[1].body.source, seen.posts[1].body.campaign], ['google', 'finishing']);
    assert((await events()).some(e => e.name === 'generate_lead' && e.brief_source === 'google'));
    assert.deepEqual([seen.errors, seen.unexpected], [[], []]);
    await context.close();
  },
  async 'browser signals and automation leave no trace on either site and lock the box'(browser) {
    for (const [name, options, locked] of [
      ['Global Privacy Control', { init: () => Object.defineProperty(navigator, 'globalPrivacyControl', { value: true }) }, true],
      ['Do Not Track', { init: () => Object.defineProperty(navigator, 'doNotTrack', { value: '1' }) }, true],
      ['blocked storage', { init: () => Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage blocked'); } }) }, true],
      ['a saved choice', { init: () => localStorage.setItem('rl-visit-alerts-opt-out', '1') }, false],
      ['automation', { webdriver: true }, null]
    ]) {
      const { page, context, seen } = await visit(browser, options);
      for (const url of [site + '/', partner, portfolio + '/', portfolio + '/film-partnerships/']) {
        await page.goto(url, google);
        if (locked === null) continue;
        await allPrivate(page);
        assert.equal(await page.locator('[data-privacy]').first().isDisabled(), locked, name + ' on ' + url);
      }
      await settle(page); nothing(seen);
      await context.close();
    }
  }
};

const only = process.env.TEST_CASE;
for (const engine of (process.env.TEST_ENGINES || 'chromium').split(',')) {
  const { browser, close } = await launch(engine);
  let passed = 0;
  try {
    // Independent contexts, a few at a time.
    const queue = Object.entries(cases).filter(([name]) => !only || name.includes(only));
    await Promise.all(Array.from({ length: 3 }, async () => {
      for (let next; (next = queue.shift());) {
        try { await next[1](browser); passed++; }
        catch (error) { error.message = '[' + engine + '] ' + next[0] + '\n' + error.message; throw error; }
      }
    }));
  } finally { await close(); }
  console.log('PASS', engine, passed, 'consent and attribution cases across both sites');
}
