// Run with node --test tests/analytics.test.mjs. The mock never fetches provider scripts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createContext, Script } from 'node:vm';

const origin = 'https://www.renderlogic.in';
const measurement = 'G-XNH281S53R';
const source = readFileSync(new URL('../analytics.js', import.meta.url), 'utf8');
const script = new Script(source, { filename: 'analytics.js' });
// Every page loads visit.js first. It decides consent and the channel. tests/visit.test.mjs covers its rules.
const visit = new Script(readFileSync(new URL('../visit.js', import.meta.url), 'utf8'), { filename: 'visit.js' });
const clone = value => structuredClone(value); // Normalize objects created in the VM.

function page(options = {}) {
    const location = new URL(options.path ?? '/contact/', origin);
    const canonical = options.canonical ?? location.origin + location.pathname;
    const scripts = [], listeners = [];
    const storage = new Map();
    if (options.optOut) storage.set('rl-visit-alerts-opt-out', '1');
    let watched = false; // Only listeners that analytics.js adds are of interest here.
    const document = {
        links: [], visibilityState: 'visible', querySelectorAll: () => [],
        referrer: options.referrer ?? '',
        body: { dataset: options.filmSite ? { filmSite: options.filmSite } : {} },
        querySelector: selector => selector === 'link[rel="canonical"]' && canonical ? { href: canonical } : null,
        createElement: tag => ({ tag }),
        head: { append: element => scripts.push(element) },
        addEventListener: (type, fn) => { if (watched && type === 'click') listeners.push(fn); }
    };
    const context = createContext({
        document, location, URL, URLSearchParams, metrics: options.metrics, sessionStorage: options.session,
        navigator: options.navigator ?? {},
        doNotTrack: options.doNotTrack,
        performance: { getEntriesByType: () => [{ type: 'navigate' }] },
        history: { state: null, replaceState: (state, title, url) => { location.href = url; } },
        setTimeout: () => 0, clearTimeout() {}, addEventListener() {},
        localStorage: {
            getItem(key) {
                if (options.storageBlocked) throw new Error('Storage unavailable');
                return storage.get(key) ?? null;
            }
        }
    });
    context.window = context;
    const run = () => {
        watched = false; visit.runInContext(context);
        watched = true; (options.script ?? script).runInContext(context);
    };
    if (options.before) options.before(context);
    run();
    function click({ href, cta, watch, download = false } = {}) {
        const element = href ? new URL(href, location) : {};
        element.dataset = { ...(cta && { cta }), ...(watch && { watch }) };
        element.hasAttribute = attr => download && attr === 'download';
        element.textContent = 'Private link text';
        const target = {
            value: 'Private form value',
            closest: selector => {
                if (href && selector.includes('a[href]')) return element;
                if (cta && selector.includes('button[data-cta]')) return element;
                return null;
            }
        };
        for (const fn of listeners) fn({ target });
    }
    const commands = type => Array.from(context.dataLayer ?? [], args => Array.from(args))
        .filter(([command]) => command === type).map(clone);
    const beforeSend = () => context.vaq.find(([name]) => name === 'beforeSend')[1];
    return { context, scripts, listeners, storage, run, click, commands, beforeSend };
}

function assertInactive(options) {
    const { scripts, listeners, context } = page(options);
    assert.deepEqual(scripts, []);
    assert.deepEqual(listeners, []);
    for (const key of ['rlTrack', 'gtag', 'dataLayer', 'vaq']) assert.equal(context[key], undefined, key);
}

test('only canonical production pages load providers', () => {
    for (const path of [
        'https://renderlogic.in/', 'https://preview.vercel.app/', 'http://localhost:3000/',
        'https://www.renderlogic.in.example.org/', '/admin', '/admin/support/', '/api', '/api/support/tickets'
    ]) assertInactive({ path });
    assertInactive({ canonical: '' });
    assertInactive({ canonical: 'https://www.renderlogic.in.example.org/blog/' });
});

test('opt-outs and blocked storage prevent all tracking setup', () => {
    assertInactive({ navigator: { globalPrivacyControl: true } });
    assertInactive({ navigator: { doNotTrack: '1' } });
    assertInactive({ doNotTrack: 'YES' });
    assertInactive({ optOut: true });
    assertInactive({ storageBlocked: true });
});

test('a second script execution cannot duplicate configuration, scripts or delegated listeners', () => {
    const p = page();
    p.run();
    assert.equal(p.commands('js').length, 1);
    assert.equal(p.commands('config').length, 1);
    assert.equal(p.context.vaq.length, 1);
    assert.equal(p.listeners.length, 1);
    assert.deepEqual(p.scripts.map(s => s.src).sort(), [
        '/_vercel/insights/script.js', 'https://www.googletagmanager.com/gtag/js?id=' + measurement
    ]);
    assert.ok(p.scripts.every(s => s.tag === 'script' && s.async && s.referrerPolicy === 'strict-origin'));
    p.click({ cta: 'home_contact' });
    assert.equal(p.commands('event').length, 1);
});

test('Google and Vercel get the canonical path and only known campaign words', () => {
    const p = page({
        path: '/contact/?name=Private&email=user%40example.org&product=rl-shotops&type=demo' +
            '&utm_source=LinkedIn&utm_medium=organic_social&utm_campaign=film_partnerships&utm_content=profile#private',
        canonical: origin + '/contact/?token=private#private',
        referrer: 'https://example.org/private/path?email=user%40example.org#private'
    });
    const url = origin + '/contact/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=film_partnerships&utm_content=profile';
    assert.deepEqual(p.commands('config'), [['config', measurement, {
        page_location: url, page_referrer: 'https://example.org/',
        allow_google_signals: false, allow_ad_personalization_signals: false
    }]]);
    const event = { type: 'pageview', url: p.context.location.href };
    assert.deepEqual(clone(p.beforeSend()(event)), { type: 'pageview', url });
    const internal = page({ referrer: origin + '/blog/?private=yes#details' });
    assert.equal(internal.commands('config')[0][2].page_referrer, origin + '/blog/');
    assert.equal(page().commands('config')[0][2].page_referrer, '');
});

test('a reference, phone number or name that looks like a campaign tag never reaches Google or Vercel', () => {
    for (const [key, value] of [
        ['utm_content', 'RL-1234567890ABCDEF'], ['utm_term', '15550000000'], ['utm_campaign', 'FP-1234567890ABCDEF'], ['utm_medium', '919447127173'],
        ['utm_source', 'achu_vijayan'], ['utm_term', 'brand_films'], ['utm_campaign', '__proto__'], ['utm_campaign', 'constructor'], ['utm_content', 'user@example.org'],
        ['utm_id', 'S-D03-02'], ['utm_age', '12'], ['utm_campaign', 'brand_films RL-1234567890ABCDEF'], ['source', 'RL-1234567890ABCDEF']
    ]) {
        // Alone, and beside a tag that is allowed through.
        for (const [before, expected] of [['', ''], ['utm_medium=referral&', '?utm_medium=referral']]) {
            const p = page({ path: '/contact/?' + before + key + '=' + encodeURIComponent(value) });
            assert.equal(p.commands('config')[0][2].page_location, origin + '/contact/' + expected, key + '=' + value);
            assert.equal(p.beforeSend()({ type: 'pageview', url: p.context.location.href }).url, origin + '/contact/' + expected);
            p.click({ cta: 'home_contact' });
            const reported = JSON.stringify([...p.commands('config'), ...p.commands('event')]);
            assert.ok(!reported.includes(value), key + '=' + value);
        }
    }
});

test('every campaign link in use still reaches the reports whole', () => {
    const documented = [...readFileSync(new URL('../SEO-OPERATIONS.md', import.meta.url), 'utf8').matchAll(/\?(utm_source=[^)\s]+)/g)].map(([, query]) => query);
    assert.equal(documented.length, 3);
    for (const query of [...documented, 'utm_source=portfolio&utm_medium=referral&utm_campaign=brand_films',
        ...['linkedin&utm_medium=organic_social&utm_campaign=film_partnerships&utm_content=profile', 'linkedin&utm_medium=organic_social&utm_campaign=film_partnerships&utm_content=featured',
            'instagram&utm_medium=organic_social&utm_campaign=film_partnerships&utm_content=bio'].map(rest => 'utm_source=' + rest)])
        assert.equal(page({ path: '/contact/?' + query }).commands('config')[0][2].page_location, origin + '/contact/?' + query);
});

test('a page that only passes someone on is not counted', () => {
    assertInactive({ path: '/', before: context => { context.passingOn = true; } });
});

test('delegated actions report intent without link text, phone numbers, email addresses or form values', () => {
    const p = page();
    p.click({ href: 'https://renderlogic.in/aaram/?session=private', cta: 'shotops_live_demo' });
    p.click({ href: '/software-lab/rl-shotops/experience/' });
    p.click({ href: '/downloads/Guides.pkg?token=private', download: true, cta: 'rl_guides_download' });
    p.click({ href: 'tel:+15550000000' });
    p.click({ href: 'mailto:user@example.org?subject=private' });
    p.click({ href: 'https://example.org/private/path?email=user%40example.org#private' });
    p.click({ cta: 'home_contact' });
    p.click({ href: '/contact/?type=demo&product=rl-shotops', cta: 'shotops_private_demo' });
    p.click({ href: '/downloads/Guides.pkg' });
    p.click();
    const event = (name, values) => ['event', name, { send_to: measurement, ...values }];
    assert.deepEqual(p.commands('event'), [
        event('cta_click', { cta_name: 'shotops_live_demo' }),
        event('demo_open', { product: 'RL ShotOps', demo: 'archive' }),
        event('demo_open', { product: 'RL ShotOps', demo: 'walkthrough' }),
        event('cta_click', { cta_name: 'rl_guides_download' }),
        event('download_click', { file_name: 'Guides.pkg' }),
        event('contact_click', { contact_method: 'phone' }),
        event('contact_click', { contact_method: 'email' }),
        event('outbound_click', { link_domain: 'example.org' }),
        event('cta_click', { cta_name: 'home_contact' }),
        event('cta_click', { cta_name: 'shotops_private_demo' })
    ]);
});

test('opting out on an open page suppresses subsequent events from both providers', () => {
    const p = page();
    p.storage.set('rl-visit-alerts-opt-out', '1');
    p.click({ cta: 'private' });
    p.context.rlTrack('support_ticket', { product: 'RL Guides' });
    assert.deepEqual(p.commands('event'), []);
    assert.equal(p.beforeSend()({ type: 'pageview', url: origin }), null);
});

test('Google’s own switch follows the choice as it stands, including one made in another tab', () => {
    const p = page(), off = () => p.context['ga-disable-' + measurement];
    assert.equal(off(), false);
    p.storage.set('rl-visit-alerts-opt-out', '1'); // No event, no reload. The next read already says no.
    assert.equal(off(), true);
    p.storage.delete('rl-visit-alerts-opt-out');
    assert.equal(off(), false);
});

test('without visit.js nothing is counted and no brief carries a source', () => {
    const p = page({ before: context => { context.rlVisit = null; Object.defineProperty(context, 'rlVisit', { value: undefined, writable: false }); } });
    assert.deepEqual([p.scripts, p.listeners, p.context.rlTrack, p.context.rlBriefAttribution], [[], [], undefined, undefined]);
});

test('Web Vitals callbacks share only rounded aggregates, never DOM attribution', async () => {
    // Substitute the asynchronous module boundary so this works without experimental VM imports.
    const mockSource = source.replace(/import\(['"]\/assets\/vendor\/web-vitals\.js['"]\)/, 'Promise.resolve(window.metrics)');
    const callbacks = {};
    const metrics = Object.fromEntries(['LCP', 'CLS', 'INP'].map(name => [
        'on' + name, callback => { callbacks[name] = callback; }
    ]));
    const p = page({ script: new Script(mockSource), metrics });
    await new Promise(resolve => setImmediate(resolve));
    for (const name of ['LCP', 'CLS', 'INP']) {
        callbacks[name]({ name, value: 0.123456, rating: 'good', entries: [{ target: 'private input' }], id: 'private' });
    }
    assert.deepEqual(p.commands('event'), ['LCP', 'CLS', 'INP'].map(name => ['event', 'web_vital', {
        send_to: measurement, metric_name: name, metric_value: 0.123, metric_rating: 'good'
    }]));
});

test('only short-lived known source tags and service categories can accompany a brief', () => {
    const data = new Map();
    const session = { getItem: k => data.get(k), setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k) };
    const key = 'rl-entry-v1';
    const p = page({path:'/film-making/ad-films/?utm_source=LinkedIn&who=private', session});
    assert.equal(p.context.rlBriefAttribution().source, 'linkedin');
    assert.deepEqual(Object.keys(JSON.parse(data.get(key))).sort(), ['at','source']);
    const brief = () => page({path:'/contact/?type=film&source=brand-films#project', session, referrer:origin+'/film-making/ad-films/'});
    const entry = brief();
    assert.deepEqual(clone(entry.context.rlBriefAttribution()), { source:'linkedin', campaign:'brand_films' });
    entry.storage.set('rl-visit-alerts-opt-out','1');
    assert.deepEqual(clone(entry.context.rlBriefAttribution()), {});
    data.set(key,JSON.stringify({source:'google',at:Date.now()-1800001}));
    assert.equal(brief().context.rlBriefAttribution().source,'unknown');
    data.set(key, JSON.stringify({source:'secret',at:Date.now()}));
    assert.equal(brief().context.rlBriefAttribution().source,'unknown');
    assert.equal(page({referrer:'https://google.com.example.org/'}).context.rlBriefAttribution().source,'referral');
    assert.equal(page({referrer:'https://www.google.co.in/search?q=private'}).context.rlBriefAttribution().source,'google');
    assert.equal(page({path:'/contact/?source=achu-commercials'}).context.rlBriefAttribution().source,'portfolio');
    assert.equal(page({path:'/contact/?utm_campaign=personal&source=private'}).context.rlBriefAttribution().campaign,'unknown');
    data.set(key,JSON.stringify({source:'instagram',at:Date.now()}));
    assertInactive({path:'/contact/?type=vfx&counts=off', session});
    assert.equal(data.has(key),false);
    // Long after the page loaded, the answer is worked out again.
    let now = 1_800_000_000_000;
    const slow = page({path:'/film-making/brief/?utm_source=google&service=editing', before: c => { c.Date = class extends Date { static now() { return now; } }; }});
    assert.deepEqual(clone(slow.context.rlBriefAttribution('editing')), { source:'google', campaign:'editing' });
    now += 1800000;
    assert.deepEqual(clone(slow.context.rlBriefAttribution('editing')), { source:'unknown', campaign:'editing' });
});

test('the portfolio is a step in a visit and never replaces the channel that began it', () => {
    const store = () => {
        const data = new Map();
        return { getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k), data };
    };
    const from = 'https://www.achuvijayan.com/';
    let session = store();
    page({ path:'/', referrer:'https://www.google.com/search?q=private', session });
    assert.equal(page({ path:'/film-making/', referrer:from, session }).context.rlBriefAttribution().source, 'google');
    assert.equal(page({ path:'/film-making/brief/?utm_source=portfolio&source=achu-commercials', referrer:from, session })
        .context.rlBriefAttribution('brand-films').source, 'google');
    session = store();
    assert.equal(page({ path:'/film-making/brief/?source=achu-portfolio', referrer:from, session }).context.rlBriefAttribution().source, 'portfolio');
    // The portfolio passes on what it knows about how the visit began.
    session = store();
    const passed = page({ path:'/film-making/brief/?type=film&source=achu-commercials&utm_source=linkedin&utm_medium=referral&utm_campaign=brand_films', referrer:from, session });
    assert.deepEqual(clone(passed.context.rlBriefAttribution('brand-films')), { source:'linkedin', campaign:'achu-commercials' });
    // A later direct visit in the same tab starts again.
    assert.equal(page({ path:'/', session }).context.rlBriefAttribution().source, 'unknown');
    assert.equal(session.data.size, 0);
});

test('a brief records the service finally chosen, and only from a fixed list', () => {
    const brief = page({ path:'/film-making/brief/?source=brand-films' }).context.rlBriefAttribution;
    assert.equal(brief('finishing').campaign, 'finishing');
    assert.equal(brief('film').campaign, 'film_making');
    assert.equal(brief().campaign, 'brand_films');
    for (const value of ['__proto__', 'Private text', {}, null]) assert.equal(brief(value).campaign, 'brand_films');
});

test('the partnership page keeps its channel without loading an analytics provider, and automation is never counted', () => {
    const session = { getItem: () => JSON.stringify({ source:'google', at:Date.now() }), setItem() {}, removeItem() {} };
    const partnership = page({ path:'/film-making/partnerships/', filmSite:'studio', referrer:origin + '/', session });
    assert.equal(partnership.context.rlBriefAttribution().source, 'google');
    assert.deepEqual(partnership.scripts, []);
    assert.deepEqual(partnership.listeners, []);
    assert.equal(partnership.context.rlTrack, undefined);
    assertInactive({ navigator: { webdriver: true } });
});

test('a film played in place is a view, and WhatsApp is a contact, never an outbound click', () => {
    const p = page();
    p.click({ href:'https://www.youtube.com/watch?v=Ru5KXsxRIRk', watch:'Ru5KXsxRIRk' });
    p.click({ href:'https://wa.me/919447127173?text=private' });
    assert.deepEqual(p.commands('event'), [
        ['event', 'film_watch', { send_to: measurement, video: 'Ru5KXsxRIRk' }],
        ['event', 'contact_click', { send_to: measurement, contact_method: 'whatsapp' }]
    ]);
});
