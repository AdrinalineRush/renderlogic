// Run from the site checkout with node --test tests/site.test.mjs. No HTTP requests.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'https://www.renderlogic.in';
const local = url => ['www.renderlogic.in', 'renderlogic.in'].includes(url.hostname);
const read = path => readFileSync(join(root, path), 'utf8');
const sitemap = read('/sitemap.xml');
const skip = new Set(['admin', 'api', 'assets', 'downloads', 'node_modules', 'output', 'support-server', 'tests']);

// Discover pages independently of the sitemap so a new article cannot silently disappear.
function* routes(path = '/') {
    for (const entry of readdirSync(join(root, path), { withFileTypes: true })) {
        if (entry.name.startsWith('.') || skip.has(entry.name)) continue;
        if (entry.isDirectory()) yield* routes(path + entry.name + '/');
        else if (entry.name === 'index.html') yield path;
    }
}

function decode(value) {
    return value.replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&#39;', "'");
}

// This site's static templates use quoted attributes. Ignore script bodies, including
// strings containing markup, when checking actual rendered tags and links.
function attributes(tag) {
    const pairs = [...tag.matchAll(/\s([\w:-]+)\s*=\s*(["'])(.*?)\2/gs)];
    return Object.fromEntries(pairs.map(([, key, , value]) => [key.toLowerCase(), decode(value.trim())]));
}

const pages = new Map();
for (const path of routes()) {
    const html = read(path + 'index.html').replace(/<!--.*?-->/gs, '');
    const scripts = [...html.matchAll(/<script\b([^>]*)>(.*?)<\/script>/gis)]
        .map(([, attrs, body]) => ({ ...attributes(attrs), body }));
    const markup = html.replace(/<script\b[^>]*>.*?<\/script>/gis, '');
    const tags = [...markup.matchAll(/<([a-z][\w-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)]
        .map(([tag, name]) => ({ ...attributes(tag), tag: name.toLowerCase() }));
    if (tags.some(t => t.tag === 'meta' && t['http-equiv']?.toLowerCase() === 'refresh')) continue;
    const ids = new Set(tags.map(t => t.id).filter(Boolean));
    pages.set(path, { markup, scripts, tags, ids });
}

test('sitemap contains each public page exactly once', () => {
    const actual = [...sitemap.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map(([, url]) => decode(url));
    assert.ok(pages.has('/software-lab/rl-shotops/experience/'));
    assert.deepEqual(actual.sort(), [...pages.keys()].map(path => origin + path).sort());
});

test('every public page can be discovered from the home page through HTML links', () => {
    const reached = new Set(['/']);
    for (const path of reached) {
        for (const { tag, href } of pages.get(path).tags) {
            if (tag !== 'a' || !href) continue;
            const url = new URL(href, origin + path);
            if (local(url) && pages.has(url.pathname)) reached.add(url.pathname);
        }
    }
    assert.deepEqual([...pages.keys()].filter(path => !reached.has(path)), [], 'orphaned pages');
});

test('each page has one primary heading, unique title and description, and its own canonical URL', () => {
    const seen = new Map();
    for (const [path, { markup, tags, ids }] of pages) {
        const meta = name => tags.filter(t => t.tag === 'meta' && (t.name || t.property) === name).map(t => t.content);
        const head = markup.split(/<\/head>/i, 1)[0];
        const titles = [...head.matchAll(/<title\b[^>]*>(.*?)<\/title>/gis)].map(([, title]) => decode(title.trim()));
        for (const [key, values] of [['title', titles], ['description', meta('description')]]) {
            assert.equal(values.length, 1, path + ' needs exactly one ' + key);
            assert.ok(values[0], path + ' empty ' + key);
            const value = key + ' ' + values[0].toLowerCase().replace(/\s+/g, ' ');
            assert.ok(!seen.has(value), path + ' duplicates ' + key + ' on ' + seen.get(value));
            seen.set(value, path);
        }
        assert.equal(tags.filter(t => t.tag === 'h1').length, 1, path + ' heading count');
        assert.equal(tags.filter(t => t.id).length, ids.size, path + ' duplicate element ID');
        const canonical = tags.filter(t => t.tag === 'link' && t.rel === 'canonical').map(t => t.href);
        assert.deepEqual(canonical, [origin + path], path + ' canonical');
        assert.deepEqual(meta('og:url'), canonical, path + ' Open Graph URL');
        assert.doesNotMatch(meta('robots').join(' '), /\bnoindex\b/i, path);
    }
});

test('all public pages have valid JSON-LD with a context and typed entities', () => {
    for (const [path, { scripts }] of pages) {
        const blocks = scripts.filter(s => s.type === 'application/ld+json');
        assert.ok(blocks.length, path + ' missing structured data');
        for (const { body } of blocks) {
            let data;
            assert.doesNotThrow(() => { data = JSON.parse(body); }, path + ' invalid JSON-LD');
            assert.ok([data].flat().length, path + ' empty JSON-LD');
            for (const item of [data].flat()) {
                assert.ok(item['@context'], path + ' missing JSON-LD context');
                const entities = item['@graph'] ?? [item];
                assert.ok(entities.length && entities.every(entity => entity['@type']), path + ' empty or untyped JSON-LD');
            }
        }
    }
});

test('each public page loads the shared analytics script exactly once, after the consent script', () => {
    const bad = [];
    for (const [path, { scripts }] of pages) {
        const order = scripts.map(s => s.src).filter(src => ['/visit.js', '/analytics.js', '/visit-alerts.js', '/support-form.js',
            '/film-making/partnerships/discovery.js', '/film-making/partnerships/form.js'].includes(src));
        if (order[0] !== '/visit.js' || order.lastIndexOf('/visit.js') !== 0) bad.push(path + ' needs /visit.js once and first');
        const count = scripts.filter(({ src }) => {
            if (!src) return false;
            const url = new URL(src, origin + path);
            return url.origin === origin && url.pathname === '/analytics.js';
        }).length;
        if (count !== 1) bad.push(path + ' (' + count + ')');
        if (scripts.some(s => s.src?.includes('googletagmanager.com/gtag/js') || s.src === '/_vercel/insights/script.js')) {
            bad.push(path + ' also loads an analytics provider directly');
        }
    }
    assert.deepEqual(bad, []);
});

test('local links, page fragments, scripts, images, downloads and CSS resources resolve', () => {
    const errors = new Set();
    const styles = new Set();
    function check(from, ref) {
        try {
            assert.ok(ref, 'empty reference');
            const url = new URL(ref, origin + from);
            if (!local(url)) return;
            const path = decodeURIComponent(url.pathname);
            assert.ok(!path.split('/').includes('..'), 'invalid path');
            if (path === '/_vercel/insights/script.js') return; // Provided by Vercel.
            if (/^\/(?:aaram|boom)(?:\/|$)/.test(path)) return; // Separately hosted productions.
            const target = pages.get(path);
            if (target) {
                const id = decodeURIComponent(url.hash.slice(1));
                if (id) assert.ok(target.ids.has(id) || (path === '/' && target.ids.has('tab-' + id)), 'missing fragment');
                return;
            }
            const file = join(root, path);
            const stat = statSync(file, { throwIfNoEntry: false });
            assert.ok(stat?.isFile() && stat.size > 0, 'missing or empty file');
            if (path.endsWith('.css')) styles.add(path);
        } catch (error) {
            errors.add(from + ' → ' + ref + ' (' + error.message + ')');
        }
    }
    for (const [path, { tags, scripts }] of pages) {
        for (const tag of [...tags, ...scripts]) {
            for (const key of ['href', 'src', 'poster', 'data-src']) if (key in tag) check(path, tag[key]);
            if (tag.action === '/api/support/partnerships') {
                assert.equal(tag.tag, 'form');
                assert.equal(tag.method, 'post');
                assert.ok(JSON.parse(read('/vercel.json')).rewrites.some(rule =>
                    rule.source === '/api/support/:endpoint*' && rule.destination === '/api/support?endpoint=:endpoint*'));
                check(path, '/api/support.js');
                assert.ok(read('/api/_lib/service.js').includes("path === '/partnerships'"));
            } else if ('action' in tag) check(path, tag.action);
            if (['og:image', 'twitter:image'].includes(tag.property || tag.name)) check(path, tag.content);
            for (const key of ['srcset', 'data-srcset', 'imagesrcset']) {
                if (!tag[key]) continue;
                for (const candidate of tag[key].split(',')) check(path, candidate.trim().split(/\s+/)[0]);
            }
        }
        for (const script of scripts.filter(s => s.type === 'application/ld+json')) {
            for (const [, ref] of script.body.matchAll(/"((?:https?:\/\/[^/"]+)?\/[^"]+?\.(?:webp|png|jpe?g|gif|svg|mp4))"/gi)) check(path, ref);
        }
    }
    for (const [, ref] of read('/analytics.js').matchAll(/import\(['"]([^'"]+)['"]\)/g)) check('/analytics.js', ref);
    // Static destinations used by the film dialogs and legacy hash redirects.
    for (const path of ['/home.js', '/script.js', '/film-making/films.js']) {
        for (const [, ref] of read(path).matchAll(/['"](\/[a-z0-9-]+\/[a-z0-9/-]*)['"]/gi)) check(path, ref);
    }
    for (const path of styles) {
        for (const [, ref] of read(path).matchAll(/url\(\s*['"]?([^)'"]+)['"]?\s*\)/gi)) check(path, ref);
    }
    for (const [, ref] of sitemap.matchAll(/<image:loc>([^<]+)<\/image:loc>/g)) check('/sitemap.xml', decode(ref));
    // The walkthrough creates its thumbnails from a static data file at runtime.
    const demo = '/software-lab/rl-shotops/experience/';
    const frames = JSON.parse(read(demo + 'shots.js').replace(/^window\.SHOTS\s*=\s*/, '').replace(/;\s*$/, ''));
    for (const { image } of frames) check(demo, image);
    assert.deepEqual([...errors], []);
});

test('film posters match the homepage and each campaign has a matching video and direct link', () => {
    const { tags } = pages.get('/film-making/');
    const featured = pages.get('/').tags.filter(t => t['data-film']).map(t => t['data-film']);
    const posters = tags.filter(t => t['data-synopsis']).map(t => t.href);
    assert.ok(featured.length);
    assert.deepEqual(posters.sort(), featured.map(slug => '/assets/homepage/' + slug + '.webp').sort());
    const players = tags.filter(t => t.tag === 'video');
    const tracks = tags.filter(t => t.tag === 'a' && t.href?.endsWith('.mp4'));
    assert.ok(players.length && players.every(t => t.poster && t.preload === 'none' && t['aria-label']));
    assert.equal(tracks.length, players.length);
    assert.deepEqual(tracks.map(t => t.href), tags.filter(t => t.type === 'video/mp4').map(t => t.src));
});

test('Aattam is a Joy Movie Productions film, separate from personal screen credits', () => {
    const home = pages.get('/').tags.find(t => t['data-film'] === 'aattam');
    const films = pages.get('/film-making/');
    const poster = films.tags.find(t => t.href === '/assets/homepage/aattam.webp');
    assert.equal(home['data-role'], 'Joy Movie Productions');
    assert.match(films.markup, /<span class="film-title">Aattam<\/span>\s*<span class="credit">2024 · Joy Movie Productions<\/span>/);
    for (const entry of [home, poster]) {
        assert.match(entry['data-synopsis'], /Joy Movie Productions produced Aattam/);
        assert.match(entry['data-synopsis'], /Achu Vijayan was one of the company’s two designated partners/);
    }
    for (const page of [films, pages.get('/about/')]) {
        for (const [table] of page.markup.matchAll(/<table\b[^>]*>.*?<\/table>/gs)) {
            assert.doesNotMatch(table, /Aattam/i);
        }
    }
    for (const path of ['/about/', '/blog/pacing-and-rhythm-ensemble-film-editing/']) {
        const paragraphs = [...pages.get(path).markup.matchAll(/<p\b[^>]*>(.*?)<\/p>/gs)]
            .map(([, text]) => text.replace(/<[^>]+>/g, '')).filter(text => /Aattam/i.test(text));
        assert.ok(paragraphs.some(text => /Joy Movie Productions produced Aattam.*two designated partners/.test(text)));
        for (const text of paragraphs) assert.doesNotMatch(text, /co[- ]?produc|credits include/i);
    }
});

test('the software directory matches the published catalogue and keeps the demo and download distinct', () => {
    const { scripts, tags } = pages.get('/software-lab/');
    const graph = JSON.parse(scripts.find(t => t.type === 'application/ld+json').body)['@graph'];
    const products = graph.find(entry => entry['@type'] === 'ItemList').itemListElement;
    const destinations = tags.filter(t => t['data-cta']?.endsWith('_product')).map(t => new URL(t.href, origin).href);
    assert.deepEqual(destinations, products.map(item => item.url));
    assert.equal(tags.find(t => t['data-cta'] === 'shotops_enquiry').href, '/contact/?type=demo&product=rl-shotops#project');
    assert.match(tags.find(t => t['data-cta'] === 'rl_guides_download').href, /^\/downloads\/RL-Guides-.*\.pkg$/);
    assert.ok(tags.filter(t => t.tag === 'a').every(t => t.href), 'Each link needs a crawlable destination');
    const screens = tags.filter(t => t.class?.split(' ').includes('app-view'));
    const controls = tags.filter(t => t['aria-pressed']);
    assert.equal(controls.length, screens.length);
    assert.equal(controls.filter(t => t['aria-pressed'] === 'true').length, 1);
});

test('film partnerships use a private form, direct contacts and a separate studio services path', () => {
    const { tags, scripts } = pages.get('/film-making/partnerships/');
    const form = tags.find(t => t.tag === 'form');
    assert.equal(form.method, 'post');
    assert.equal(form.action, '/api/support/partnerships');
    assert.ok(!scripts.some(t => t.src?.includes('visit-alerts')));
    const links = tags.filter(t => t.tag === 'a').map(t => t.href);
    assert.ok(links.includes('https://www.achuvijayan.com/film-partnerships/'));
    assert.ok(links.includes('/film-making/brief/#project'));
    assert.ok(links.includes('tel:+919447127173'));
    assert.ok(links.some(link => link.startsWith('https://wa.me/919447127173?text=')));
});

test('live-action work is credited and ad production, editing and finishing briefs remain distinct', () => {
    const route = '/film-making/ad-films/';
    const films = pages.get('/film-making/');
    const ads = pages.get(route);
    for (const page of [pages.get('/'), films]) {
        assert.ok(page.tags.some(t => t.tag === 'a' && t.href === route), 'missing ad film production link');
    }
    assert.match(films.markup, /id="brand-films"[^]*?Dr. Joy’s Medstore[^]*?Beylim Content Factory[^]*?id="campaigns-heading"/);
    assert.match(ads.markup, /directed and edited by Achu Vijayan[^]*?Beylim Content Factory/);
    const briefs = [
        [ads, 'ad_film_brief', 'brand-films'],
        [ads, 'ad_production_request', 'brand-films'],
        [ads, 'ad_editing_request', 'editing'],
        [ads, 'ad_finishing_request', 'finishing'],
        [films, 'brand_film_brief', 'brand-films'],
        [films, 'brand_film_finishing', 'finishing'],
        [pages.get('/film-making/editing/'), 'editing_brief', 'editing'],
        [pages.get('/film-making/colour-grading-vfx/'), 'finishing_brief', 'finishing']
    ];
    for (const [page, cta, source] of briefs) {
        const link = page.tags.find(t => t.tag === 'a' && t['data-cta'] === cta);
        assert.ok(link, cta);
        const url = new URL(link.href, origin);
        assert.equal(url.origin + url.pathname + url.hash, origin + '/film-making/brief/#project', cta);
        assert.equal(url.searchParams.get('service'), source, cta);
        assert.equal(url.searchParams.has('source'), false, cta + ' must not use a tracking tag for a service');
    }
});

const visible = page => page.markup.replace(/<head\b.*?<\/head>/is, '').replace(/<style\b.*?<\/style>/gis, '')
    .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('film and finishing briefs have their own desk from every link through to the form', () => {
    const brief = pages.get('/film-making/brief/');
    const contact = pages.get('/contact/');
    assert.equal(brief.tags.find(t => t['data-ticket-form'])['data-desk'], 'film');
    assert.equal(contact.tags.find(t => t['data-ticket-form'])['data-desk'], undefined);
    assert.doesNotMatch(visible(brief), /ticket|\bwithin \d|\b\d+ hours|working days?/i, 'support wording or an unapproved reply time');
    assert.ok(contact.tags.some(t => t.href === '/film-making/brief/'));
    for (const [path, { tags }] of pages) for (const { href } of tags)
        assert.doesNotMatch(href || '', /\/contact\/\?type=(?:film|vfx)/, path);
    // The live portfolio still links to the earlier address. Both forms of it must keep working.
    const { redirects } = JSON.parse(read('/vercel.json'));
    for (const source of ['/contact', '/contact/']) for (const value of ['film', 'vfx']) {
        const rule = redirects.find(r => r.source === source && r.has?.[0].key === 'type' && r.has[0].value === value);
        assert.equal(rule?.destination, '/film-making/brief/', source + ' ' + value);
        assert.equal(rule.permanent, false);
    }
    const form = read('/support-form.js');
    assert.match(form, /location\.replace\('\/film-making\/brief\/' \+ location\.search \+ '#project'\)/);
    assert.doesNotMatch(form.slice(form.indexOf('const services'), form.indexOf('const products')), /[₹$€£]|\bINR|\bUSD|\bAED/, 'invented rate');
});

test('the homepage leads with films and commercials and leaves software help and affiliate terms to Software Lab', () => {
    const home = pages.get('/');
    const actions = home.markup.match(/<div class="cinema-actions">.*?<\/div>/s)[0];
    assert.match(actions, /data-watch="Ru5KXsxRIRk"[^]*?\/film-making\/ad-films\/[^]*?class="quiet" href="\/software-lab\/"/);
    assert.doesNotMatch(visible(home), /affiliate|commission|support center|npm install|media kit/i);
    const help = pages.get('/software-lab/help/');
    const text = visible(help);
    for (const id of ['documentation', 'support', 'affiliate', 'mediakit']) {
        assert.ok(help.ids.has(id), id);
        assert.match(read('/script.js'), new RegExp(id + ": '/software-lab/help/'"));
    }
    // No rate, payout or dashboard is promised anywhere until the owner confirms a programme.
    for (const [path, page] of pages)
        assert.doesNotMatch(visible(page) + page.tags.map(t => t.content || '').join(' '), /\b20 ?%|commission(?:s|ed)?\b.{0,20}(?:recurring|rate)|recurring|payout|partner link|affiliate programme|real-time/i, path);
    assert.match(text, /Referral enquiries.*agree the terms with you in writing before you start/);
    assert.ok(help.tags.some(t => t['data-cta'] === 'help_referral_enquiry' && t.href === '/contact/?type=general#project'));
});

test('contact routes put film work first, keep software support close, and carry the right label', () => {
    const find = (path, cta) => pages.get(path).tags.find(t => t.tag === 'a' && t['data-cta'] === cta);
    // The homepage's first button is a brief. General contact and software support stay on the page.
    assert.equal(find('/', 'home_brief').href, '/film-making/brief/');
    assert.match(find('/', 'home_brief').class, /cinema-contact/);
    assert.equal(find('/', 'home_contact').href, '/contact/');
    assert.equal(find('/', 'home_support').href, '/contact/?type=support#project');
    const contact = pages.get('/contact/'), hrefs = contact.tags.filter(t => t.tag === 'a').map(t => t.href);
    const main = contact.markup.slice(contact.markup.indexOf('<main'));
    assert.ok(main.indexOf('contact_film_brief') < main.indexOf('id="project"'), 'film work comes before the form');
    assert.ok(hrefs.includes('/film-making/partnerships/') && hrefs.includes('#project') && hrefs.includes('/software-lab/help/'));
    // Help asks for support, with no product chosen for the visitor.
    const help = pages.get('/software-lab/help/');
    assert.equal(help.tags.find(t => t.class?.includes('btn-nav')).href, '/contact/?type=support#project');
    assert.equal(help.tags.find(t => t.class?.includes('btn-nav'))['data-cta'], 'help_contact');
    assert.ok(!help.tags.some(t => /rl[_-]records/.test((t.href || '') + (t['data-cta'] || ''))));
    // Every software or general link with a purpose lands on the form itself. A label names the page it is on.
    for (const [path, { tags }] of pages) for (const t of tags.filter(t => t.tag === 'a' && /^\/contact\/\?/.test(t.href || ''))) {
        assert.match(t.href, /^\/contact\/\?type=(support|demo|development|general)(&product=[a-z-]+)?#project$/, path);
        const product = path.match(/^\/software-lab\/(rl-[a-z-]+)\/$/)?.[1];
        if (product && t.href.includes('product=')) assert.ok(t.href.includes('product=' + product), path + ' → ' + t.href);
    }
});

test('the brief page promises only what the page can show, whatever happens to the email', () => {
    const text = visible(pages.get('/film-making/brief/'));
    assert.match(text, /Your reference appears on this page as soon as the brief is saved\. The page also says whether a confirmation email went out\./);
    assert.doesNotMatch(text, /reference[^.]*by email|and by email/i);
});

test('Cathay Pacific appears only where it did before the audit', () => {
    const where = [...pages].filter(([, { markup, scripts }]) => /cathay/i.test(markup + scripts.map(s => s.body))).map(([path]) => path);
    assert.deepEqual(where.sort(), ['/film-making/', '/film-making/partnerships/']);
    assert.match(pages.get('/film-making/').markup, /Cathay Pacific — Student Fare<span class="metadata">1:07<\/span>/);
    assert.match(pages.get('/film-making/partnerships/').markup, /<span>Cathay Pacific · AI film<\/span>/);
});

test('personal roles are kept apart from the companies in the official trailers', () => {
    for (const path of ['/film-making/', '/about/'])
        assert.match(visible(pages.get(path)), /These are Achu’s own roles, not the full credits\..*Iris Pixel for visual effects on Vichithram and Iris Studio on Charles Enterprises/, path);
    assert.match(pages.get('/film-making/vichithram/').markup, /<dt>Visual effects studio<\/dt><dd>Iris Pixel<\/dd>/);
});

test('an old homepage address is forwarded after the visit is read and before anything counts it', () => {
    const order = pages.get('/').scripts.map(s => s.src).filter(Boolean);
    assert.deepEqual(order.slice(0, 4), ['/visit.js', '/script.js', '/analytics.js', '/visit-alerts.js']);
    assert.equal(order.filter(src => src === '/script.js').length, 1);
    const contact = pages.get('/contact/').scripts.map(s => s.src).filter(Boolean);
    assert.ok(contact.indexOf('/support-form.js') < contact.indexOf('/analytics.js'), 'the older film links are forwarded first too');
});

test('a named enquiry says what is saved with it, beside the consent box', () => {
    const { markup } = pages.get('/film-making/partnerships/');
    const form = markup.match(/<form id="partnership-form".*?<\/form>/s)[0];
    assert.match(form, /remembers how you arrived, such as Google or Achu’s portfolio, we save that word with your name and enquiry[^]*name="consent"/);
    assert.match(markup, /<input type="checkbox" data-privacy> Don’t count my visit or save how I arrived/);
    assert.match(markup, /Nothing loads from YouTube until you press play\./);
    assert.ok(!pages.get('/film-making/partnerships/').tags.some(t => /ytimg|youtube-nocookie/.test(t.src || '')));
    assert.match(read('/support-form.js'), /we save that word with your brief/);
});

// Width and height from a PNG, JPEG or WebP header.
function imageSize(data) {
    if (data.toString('latin1', 1, 4) === 'PNG') return [data.readUInt32BE(16), data.readUInt32BE(20)];
    if (data.toString('latin1', 8, 12) === 'WEBP') {
        const kind = data.toString('latin1', 12, 16);
        if (kind === 'VP8X') return [data.readUIntLE(24, 3) + 1, data.readUIntLE(27, 3) + 1];
        if (kind === 'VP8L') { const bits = data.readUInt32LE(21); return [(bits & 0x3fff) + 1, (bits >> 14 & 0x3fff) + 1]; }
        return [data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff];
    }
    for (let at = 2; at < data.length; at += 2 + data.readUInt16BE(at + 2))
        if (data[at] === 0xff && data[at + 1] >= 0xc0 && data[at + 1] <= 0xc3) return [data.readUInt16BE(at + 7), data.readUInt16BE(at + 5)];
}
test('every declared preview size matches its picture', () => {
    const real = url => imageSize(readFileSync(join(root, decodeURIComponent(new URL(url, origin).pathname))));
    for (const [path, { tags, scripts }] of pages) {
        const meta = name => tags.find(t => t.tag === 'meta' && t.property === name)?.content;
        if (meta('og:image')) assert.deepEqual([meta('og:image:width'), meta('og:image:height')], real(meta('og:image')).map(String), path);
        for (const { body } of scripts.filter(s => s.type === 'application/ld+json')) JSON.parse(body, function (key, value) {
            if (value?.['@type'] === 'ImageObject' && value.width) assert.deepEqual([value.width, value.height], real(value.url), path + ' structured data');
            return value;
        });
    }
    assert.deepEqual(real('/assets/home.png'), [1320, 780]);
});

test('one trading name is used until the registered company name is confirmed', () => {
    for (const [path, { markup, scripts }] of pages) {
        assert.doesNotMatch(markup + scripts.map(s => s.body).join(' '), /private limited|"legalName"/i, path);
    }
});

test('producer credits, release dates and company history match the approved wording on every page', () => {
    const table = path => pages.get(path).markup.match(/<table\b.*?<\/table>/s)[0].replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
    const films = table('/film-making/'), about = table('/about/');
    assert.match(films, /\|2022\|Vichithram\|Director, editor, producer, VFX\|/);
    assert.match(films, /\|2023\|Charles Enterprises\|Editor, producer, VFX\|/);
    assert.match(films, /\|2022\|Mukundan Unni Associates\|Co-producer\|/);
    assert.match(films, /\|2027\|Boom Bang\|/);
    assert.match(about, /Vichithram\|2022\|Director, editor, producer, VFX/);
    assert.match(about, /Charles Enterprises\|2023\|Editor, producer, VFX/);
    assert.match(about, /Boom Bang\|2027\|/);
    assert.equal(pages.get('/').tags.find(t => t['data-film'] === 'boom-bang')['data-year'], 'Upcoming · 2027');
    assert.match(pages.get('/film-making/').markup, /Boom Bang<\/span>\s*<span class="credit">Upcoming · 2027 · Visual effects/);
    assert.match(pages.get('/film-making/colour-grading-vfx/').markup, /Boom Bang<\/span> Malayalam · Upcoming · 2027/);
    for (const [path, page] of pages) assert.doesNotMatch(visible(page), /Nov(?:ember)? 2026/, path);
});

test('verified trailers and viewing pages agree across the site and never attach to Aattam', () => {
    const keys = ['data-trailer', 'data-trailer-label', 'data-view-name', 'data-view-url'];
    const pick = tag => Object.fromEntries(keys.filter(key => tag[key]).map(key => [key, tag[key]]));
    const home = Object.fromEntries(pages.get('/').tags.filter(t => t['data-film']).map(t => [t['data-film'], pick(t)]));
    const films = Object.fromEntries(pages.get('/film-making/').tags.filter(t => t['data-synopsis'])
        .map(t => [t.href.split('/').pop().replace('.webp', ''), pick(t)]));
    assert.deepEqual(films, home);
    for (const slug of ['aattam', 'boom-bang', 'house-for-sale']) assert.deepEqual(home[slug], {}, slug);
    for (const [slug, links] of Object.entries(home)) {
        if (links['data-trailer']) assert.match(links['data-trailer'], /^[\w-]{11}$/, slug);
        assert.equal(Boolean(links['data-view-name']), Boolean(links['data-view-url']), slug);
    }
    const story = pages.get('/film-making/vichithram/');
    assert.ok(story.tags.some(t => t['data-watch'] === 'Ru5KXsxRIRk'));
    assert.ok(story.tags.some(t => t.href === home.vichithram['data-view-url']));
    for (const [path, { tags, scripts }] of pages) {
        for (const tag of tags.filter(t => t['data-watch'])) {
            assert.equal(tag.href, 'https://www.youtube.com/watch?v=' + tag['data-watch'], path + ' needs a working plain link');
            assert.ok(tag['data-title'], path);
            assert.ok(scripts.some(s => s.src === '/watch.js'), path + ' needs the player');
        }
    }
});

test('the ad page shows one approved client, credits the co-director and separates companies from personal roles', () => {
    const { markup } = pages.get('/film-making/ad-films/');
    const jobs = [...markup.matchAll(/<article class="job">(.*?)<\/article>/gs)].map(([, body]) => body);
    assert.equal(jobs.length, 1);
    assert.match(markup, /<h2 id="work-heading">Two films, <em>one client\.<\/em><\/h2>/);
    assert.deepEqual([...new Set([...jobs[0].matchAll(/data-watch="([^"]+)"/g)].map(([, id]) => id))].sort(), ['CgLIa42pw70', 'xxp5gB2fTbI']);
    const facts = [...jobs[0].matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/g)].map(([, key, value]) => [key, value]);
    assert.deepEqual(facts, [['Achu’s role', 'Director and editor'], ['Co-director', 'Suraj Raj'], ['Production', 'Beylim Content Factory'],
        ['Agency', 'Joymovie Productions'], ['Cinematography', 'Kannan Patteri'], ['Visual effects', 'Iris Studio'], ['Colour', 'Joyner Thomas']]);
    assert.match(pages.get('/film-making/').markup, /Dr\. Joy’s Medstore<\/h3>\s*<p class="copy">Directed and edited by Achu Vijayan\.<br>Co-directed by Suraj Raj\. Produced by Beylim Content Factory\./);
    // Neither has the owner's approval for this page. Their earlier listings elsewhere are untouched.
    assert.doesNotMatch(markup, /cathay|td3I1mamYR4|pappai|VFSJlloIPgc|three jobs/i);
    assert.doesNotMatch(markup, /300\+|testimonial|award-winning/i);
    assert.match(markup, /This is a framing study, not a client job\./);
});

test('the published build includes the player and withholds stock files named after clients', () => {
    const build = read('/build-static.cjs');
    for (const file of ['visit.js', 'watch.js', 'watch.css', 'script.js', 'support-form.js']) assert.ok(build.includes("'" + file + "'"), file);
    for (const file of ['allwyn.jpg', 'breeze.jpg', 'sc_banca.jpg']) {
        assert.ok(build.includes("'" + file + "'"), file);
        for (const [path, { markup, scripts }] of pages) assert.ok(!(markup + scripts.map(s => s.body)).includes(file), path);
    }
});
