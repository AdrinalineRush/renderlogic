// Run with node --test tests/analytics.test.mjs. The mock never fetches provider scripts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createContext, Script } from 'node:vm';

const origin = 'https://www.renderlogic.in';
const measurement = 'G-XNH281S53R';
const source = readFileSync(new URL('../analytics.js', import.meta.url), 'utf8');
const script = new Script(source, { filename: 'analytics.js' });
const clone = value => structuredClone(value); // Normalize objects created in the VM.

function page(options = {}) {
    const location = new URL(options.path ?? '/contact/', origin);
    const canonical = options.canonical ?? location.origin + location.pathname;
    const scripts = [], listeners = [];
    const storage = new Map();
    if (options.optOut) storage.set('rl-visit-alerts-opt-out', '1');
    const document = {
        referrer: options.referrer ?? '',
        querySelector: selector => selector === 'link[rel="canonical"]' && canonical ? { href: canonical } : null,
        createElement: tag => ({ tag }),
        head: { append: element => scripts.push(element) },
        addEventListener: (type, fn) => { if (type === 'click') listeners.push(fn); }
    };
    const context = createContext({
        document, location, URL, URLSearchParams, metrics: options.metrics, sessionStorage: options.session,
        navigator: options.navigator ?? {},
        doNotTrack: options.doNotTrack,
        localStorage: {
            getItem(key) {
                if (options.storageBlocked) throw new Error('Storage unavailable');
                return storage.get(key) ?? null;
            }
        }
    });
    context.window = context;
    const run = () => (options.script ?? script).runInContext(context);
    run();
    function click({ href, cta, download = false } = {}) {
        const element = href ? new URL(href, location) : {};
        element.dataset = cta ? { cta } : {};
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

test('Google and Vercel use the canonical path and only well-formed campaign values', () => {
    const p = page({
        path: '/contact/?name=Private&email=user%40example.org&product=rl-shotops&type=demo' +
            '&utm_source=LinkedIn&utm_medium=social&utm_campaign=shot_ops-01&utm_content=user%40example.org' +
            '&utm_term=' + 'x'.repeat(65) + '#private',
        canonical: origin + '/contact/?token=private#private',
        referrer: 'https://example.org/private/path?email=user%40example.org#private'
    });
    const url = origin + '/contact/?utm_source=LinkedIn&utm_medium=social&utm_campaign=shot_ops-01';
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
});
