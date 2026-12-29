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

test('each public page loads the shared analytics script exactly once', () => {
    const bad = [];
    for (const [path, { scripts }] of pages) {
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
    assert.equal(tags.find(t => t['data-cta'] === 'shotops_enquiry').href, '/contact/?type=demo&product=rl-shotops');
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
    assert.ok(links.includes('/contact/?type=film'));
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
        [ads, 'ad_film_brief', 'film', 'brand-films'],
        [ads, 'ad_production_request', 'film', 'brand-films'],
        [ads, 'ad_editing_request', 'film', 'editing'],
        [ads, 'ad_finishing_request', 'vfx', 'finishing'],
        [films, 'brand_film_brief', 'film', 'brand-films'],
        [films, 'brand_film_finishing', 'vfx', 'finishing'],
        [pages.get('/film-making/editing/'), 'editing_brief', 'film', 'editing'],
        [pages.get('/film-making/colour-grading-vfx/'), 'finishing_brief', 'vfx', 'finishing']
    ];
    for (const [page, cta, category, source] of briefs) {
        const link = page.tags.find(t => t.tag === 'a' && t['data-cta'] === cta);
        assert.ok(link, cta);
        const url = new URL(link.href, origin);
        assert.equal(url.origin + url.pathname + url.hash, origin + '/contact/#project', cta);
        assert.equal(url.searchParams.get('type'), category, cta);
        assert.equal(url.searchParams.get('source'), source, cta);
    }
});
