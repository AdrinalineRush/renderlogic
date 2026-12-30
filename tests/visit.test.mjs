// Run with node --test tests/visit.test.mjs. Consent and attribution on a bare page, with a clock we control.
// The same rules run on achuvijayan.com, whose visit-source.js is this file with different settings.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createContext, Script } from 'node:vm';

const script = new Script(readFileSync(new URL('../visit.js', import.meta.url), 'utf8'), { filename: 'visit.js' });
const origin = 'https://www.renderlogic.in', minute = 60000;
const keys = { optOut: 'rl-visit-alerts-opt-out', entry: 'rl-entry-v1', thisVisit: 'rl-counts-off', counted: 'rl-counted-v1' };

function store(blocked) {
    const data = new Map();
    const guard = fn => (...args) => { if (blocked) throw new Error('Storage blocked'); return fn(...args); };
    return { data, getItem: guard(k => data.get(k) ?? null), setItem: guard((k, v) => { data.set(k, String(v)); }), removeItem: guard(k => { data.delete(k); }) };
}
// One tab. `clock`, `local` and `session` can be shared, as a browser shares them.
function tab({ path = '/', referrer = '', links = [], clock = { now: 1_800_000_000_000 }, local = store(), session = store(), navigator = {}, type = 'navigate' } = {}) {
    const location = new URL(path, origin), handlers = {}, sent = [], timers = [];
    const box = { checked: null, disabled: null, matches: s => s === '[data-privacy]' };
    const nodes = links.map(href => {
        const node = {
            referrerPolicy: '', at: new URL(href, location).href, raw: href,
            getAttribute: () => node.raw, matches: () => false, closest: () => node,
            get href() { return node.raw.startsWith('#') ? new URL(node.raw, location).href : node.at; },
            set href(value) { node.raw = value; node.at = new URL(value, location).href; }
        };
        return node;
    });
    const on = (type, fn) => { (handlers[type] ||= []).push(fn); };
    class Clock extends Date { static now() { return clock.now; } }
    const context = createContext({
        URL, URLSearchParams, Date: Clock, location, navigator, localStorage: local, sessionStorage: session,
        document: { referrer, links: nodes, visibilityState: 'visible', querySelectorAll: () => [box], addEventListener: on, removeEventListener() {} },
        performance: { getEntriesByType: () => [{ type }] },
        history: { state: null, replaceState: (state, title, url) => { location.href = url; } },
        setTimeout: (fn, wait) => { timers.push({ fn, at: clock.now + wait }); return timers.length; }, clearTimeout: id => { if (id) timers[id - 1] = null; },
        fetch: async (url, options) => { sent.push(JSON.parse(options.body)); },
        addEventListener: on
    });
    context.window = context;
    const run = () => script.runInContext(context);
    run();
    const fire = (type, event = {}) => { for (const fn of handlers[type] || []) fn(event); };
    return {
        visit: context.rlVisit, box, links: nodes, location, local, session, clock, sent, run, handlers,
        tick(checked) { box.checked = checked; fire('change', { target: box }); },
        storage: () => fire('storage', { key: keys.optOut }), restore: () => fire('pageshow', { persisted: true }),
        press: i => { fire('pointerdown', { target: nodes[i] }); return nodes[i].href; },
        wait(ms) { clock.now += ms; for (const [i, t] of timers.entries()) if (t && t.at <= clock.now) { timers[i] = null; t.fn(); } }
    };
}
const google = 'https://www.google.com/search?q=private';
const portfolio = 'https://www.achuvijayan.com/#commercials';
const channelOf = href => new URL(href).searchParams.get('utm_source');

test('a channel lasts to the last millisecond of 30 minutes and not one longer, even if no timer has run', () => {
    for (const [elapsed, expected] of [[30 * minute - 1, 'google'], [30 * minute, 'unknown'], [31 * minute, 'unknown']]) {
        const t = tab({ referrer: google, links: [portfolio] });
        assert.equal(channelOf(t.links[0].href), 'google');
        t.clock.now += elapsed;
        assert.equal(t.visit.current(), expected, elapsed);
        if (expected === 'unknown') assert.equal(channelOf(t.links[0].href), null, 'asking also refreshes the links');
    }
});

test('a link is corrected as it is pressed, and by the timer when nobody touches the page', () => {
    const pressed = tab({ referrer: google, links: [portfolio] });
    pressed.clock.now += 31 * minute;
    assert.equal(channelOf(pressed.press(0)), null);
    const left = tab({ referrer: google, links: [portfolio] });
    left.wait(31 * minute);
    assert.equal(channelOf(left.links[0].href), null);
});

test('the 30 minutes run from the start of the visit on either site', () => {
    const first = tab({ referrer: google, links: [portfolio] });
    first.clock.now += 20 * minute;
    const crossed = new URL(first.press(0));
    assert.deepEqual([crossed.searchParams.get('utm_source'), crossed.searchParams.get('utm_age')], ['google', '20']);
    first.clock.now += 9 * minute;
    assert.equal(first.visit.current(), 'google');
    first.clock.now += 1000;
    assert.equal(channelOf(first.press(0)), null, 'in its last minute the channel stays here');
    // The same rule on arrival: 20 minutes are already spent.
    const next = tab({ path: '/?utm_source=google&utm_age=20', referrer: 'https://www.achuvijayan.com/' });
    next.clock.now += 9 * minute;
    assert.equal(next.visit.current(), 'google');
    next.clock.now += 1 * minute;
    assert.equal(next.visit.current(), 'unknown');
    for (const age of ['-5', '1e9', '2.5', 'private', '999'])
        assert.equal(tab({ path: '/?utm_source=google&utm_age=' + encodeURIComponent(age) }).visit.current(), 'google', 'a made-up age counts as none');
    assert.equal(tab({ path: '/?utm_source=google&utm_age=30' }).visit.current(), 'unknown');
});

test('reloading or going back continues a visit and never starts its clock again', () => {
    for (const type of ['reload', 'back_forward']) for (const [path, referrer] of [['/', google], ['/?utm_source=google', '']]) {
        const first = tab({ path, referrer }), again = () => tab({ path, referrer, type, session: first.session, clock: first.clock });
        first.clock.now += 29 * minute;
        assert.equal(again().visit.current(), 'google');
        first.clock.now += 2 * minute;
        assert.equal(again().visit.current(), 'unknown', type + ' ' + path);
    }
});

test('a no in one tab reaches the others: box, links, stored channel and counts', () => {
    const local = store(), clock = { now: 1_800_000_000_000 };
    const first = tab({ referrer: google, links: [portfolio, '/film-making/'], local, clock }), second = tab({ local, clock });
    second.tick(true);
    // Before the browser delivers the event, anything that asks already gets the new answer.
    first.visit.count('starts');
    assert.deepEqual(first.sent, []);
    first.storage();
    assert.equal(first.box.checked, true);
    assert.equal(first.links[0].href, 'https://www.achuvijayan.com/?counts=off#commercials');
    assert.equal(first.links[0].referrerPolicy, 'no-referrer');
    assert.equal(first.links[1].href, origin + '/film-making/', 'pages here read the same saved choice');
    assert.equal(first.session.data.has(keys.entry), false);
    // A later yes does not bring the forgotten channel back.
    second.tick(false); first.storage();
    assert.equal(first.box.checked, false);
    assert.equal(first.visit.current(), 'unknown');
    assert.equal(first.links[0].href, portfolio);
});

test('a page restored whole by the Back button catches up with a choice made since', () => {
    const t = tab({ referrer: google, links: [portfolio] });
    t.local.setItem(keys.optOut, '1'); // The same tab, so no storage event arrives.
    t.restore();
    assert.equal(t.box.checked, true);
    assert.match(t.links[0].href, /counts=off/);
});

test('counts=off covers the whole visit: every link, the other site, and an address that lost it', () => {
    const t = tab({ path: '/film-making/ad-films/?counts=off&utm_source=google&utm_campaign=private', referrer: google,
        links: [portfolio, '/film-making/brief/?service=editing&source=achu-portfolio&utm_medium=x#project', '/film-making/ad-films/#work', '#work', 'https://www.youtube.com/watch?v=a', '/downloads/a.pkg'] });
    assert.equal(t.visit.optedOut(), true);
    assert.equal(t.location.search, '?counts=off', 'campaign tags leave the address too');
    assert.deepEqual(t.links.map(l => l.href), [
        'https://www.achuvijayan.com/?counts=off#commercials',
        origin + '/film-making/brief/?service=editing&counts=off#project',
        origin + '/film-making/ad-films/?counts=off#work', // The same page, so the browser jumps without a reload.
        origin + '/film-making/ad-films/?counts=off#work',
        'https://www.youtube.com/watch?v=a', origin + '/downloads/a.pkg'
    ]);
    const later = tab({ path: '/about/', referrer: origin + '/', session: t.session });
    assert.equal(later.visit.optedOut(), true);
    assert.equal(later.location.search, '?counts=off', 'an address that lost it gets it back, so a new tab inherits it');
    // Unticking is a clear yes. It ends the visit's setting and tidies the address.
    t.tick(false);
    assert.equal(t.visit.optedOut(), false);
    assert.equal(t.location.search, '');
    assert.equal(t.links[0].href, portfolio);
});

test('a jump within the page keeps its address in both consent states, so a half-written form is never reloaded', () => {
    const t = tab({ path: '/film-making/partnerships/?utm_source=google', links: ['/film-making/partnerships/#enquiry', '/film-making/partnerships/'] });
    assert.equal(t.links[0].href, origin + '/film-making/partnerships/?utm_source=google#enquiry');
    assert.equal(t.links[1].href, origin + '/film-making/partnerships/');
    t.tick(true);
    assert.equal(t.press(0), origin + '/film-making/partnerships/#enquiry');
    assert.equal(t.location.href, origin + '/film-making/partnerships/', 'the same address, so the browser only scrolls');
});

test('browser signals and blocked storage count as a no and lock the box', () => {
    for (const options of [{ navigator: { globalPrivacyControl: true } }, { navigator: { doNotTrack: '1' } }, { local: store(true), session: store(true) }]) {
        const t = tab({ referrer: google, links: [portfolio], ...options });
        assert.equal(t.visit.optedOut(), true);
        assert.deepEqual([t.box.checked, t.box.disabled], [true, true]);
        assert.match(t.links[0].href, /counts=off/);
        t.visit.count('views');
        assert.deepEqual(t.sent, []);
    }
});

test('a no holds on the page even when the browser refuses to save it', () => {
    const local = store(); local.setItem = () => { throw new Error('Quota'); };
    const t = tab({ referrer: google, links: [portfolio, '/about/'], local });
    t.tick(true);
    assert.equal(t.visit.optedOut(), true);
    assert.equal(t.links[1].href, origin + '/about/?counts=off');
    assert.equal(t.location.search, '?counts=off', 'and it survives a reload');
});

test('an ordinary visit is still credited to where it began, and only from a fixed list', () => {
    const session = store(), clock = { now: 1_800_000_000_000 };
    assert.equal(tab({ referrer: google, session, clock }).visit.current(), 'google');
    assert.equal(tab({ path: '/film-making/', referrer: 'https://www.achuvijayan.com/', session, clock }).visit.current(), 'google', 'the other site is a step');
    assert.equal(tab({ path: '/', session, clock }).visit.current(), 'unknown', 'a later direct visit starts again');
    assert.equal(tab({ referrer: 'https://google.com.example.org/' }).visit.current(), 'referral');
    assert.equal(tab({ path: '/?utm_source=private-name' }).visit.current(), 'unknown');
    assert.equal(tab({ path: '/?source=achu-portfolio' }).visit.current(), 'portfolio');
    const t = tab({ referrer: 'https://www.linkedin.com/feed/?who=private', links: [portfolio] });
    assert.deepEqual(Object.keys(JSON.parse(t.session.data.get(keys.entry))).sort(), ['at', 'source']);
    assert.equal(t.links[0].href, 'https://www.achuvijayan.com/?utm_source=linkedin&utm_age=1#commercials');
});

test('one count per action and page in 30 minutes, and never from automation or a preview', () => {
    const t = tab({ path: '/film-making/partnerships/', referrer: google });
    t.visit.countView('views'); t.visit.count('views');
    const reloaded = tab({ path: '/film-making/partnerships/', type: 'reload', session: t.session, clock: t.clock });
    reloaded.visit.countView('views');
    assert.deepEqual([...t.sent, ...reloaded.sent], [{ site: 'studio', source: 'google', event: 'views' }]);
    t.clock.now += 31 * minute;
    t.visit.count('views');
    assert.deepEqual(t.sent.at(-1), { site: 'studio', source: 'unknown', event: 'views' });
    for (const options of [{ navigator: { webdriver: true } }, { path: 'https://preview.vercel.app/' }]) {
        const quiet = tab(options); quiet.visit.count('views'); assert.deepEqual(quiet.sent, []);
    }
});

test('off wins over on, in any order, and leaves one clear setting behind', () => {
    for (const query of ['?counts=on&counts=off', '?counts=off&counts=on', '?counts=off&counts=off&utm_source=google']) {
        const t = tab({ path: '/film-making/ad-films/' + query, referrer: google, links: [portfolio, '/film-making/brief/?service=finishing&counts=on#project'] });
        assert.equal(t.visit.optedOut(), true, query);
        assert.equal(t.location.search, '?counts=off', query);
        assert.equal(t.links[0].href, 'https://www.achuvijayan.com/?counts=off#commercials');
        assert.equal(t.links[1].href, origin + '/film-making/brief/?service=finishing&counts=off#project');
        t.visit.count('views');
        assert.deepEqual(t.sent, []);
        t.tick(false);
        assert.equal(t.location.search, '', 'a clear yes removes every copy');
    }
    assert.equal(tab({ path: '/?counts=on' }).visit.optedOut(), false);
});

test('loading the script twice changes nothing', () => {
    const t = tab({ referrer: google }), before = Object.values(t.handlers).flat().length, api = t.visit;
    t.run();
    assert.equal(Object.values(t.handlers).flat().length, before);
    assert.equal(api, t.visit);
});
