import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const path = '/software-lab/rl-shotops/experience/';
const canonical = 'https://www.renderlogic.in' + path;
const read = name => readFileSync(new URL(path.slice(1) + name, root), 'utf8');

function checkAsset(ref) {
    const asset = new URL(ref, canonical);
    assert.equal(new URL(ref, canonical.slice(0, -1)).href, asset.href, ref + ' changes without the trailing slash');
    assert.ok(statSync(new URL(asset.pathname.slice(1), root)).isFile(), ref);
}

test('ShotOps walkthrough loads the same assets with or without a trailing slash', () => {
    const tags = read('index.html').matchAll(/<(?:img|script|link)\b[^>]*?\s(?:src|href)=["']([^"']+)["']/gi);
    const assets = [...tags].map(([, ref]) => ref).filter(ref => /\.(?:css|js|webp|png|jpg)$/.test(ref));
    for (const ref of assets) checkAsset(ref);
    for (const name of ['motion.css', 'motion.js', 'shots.js', 'logo.png', 'frames/02.jpg', 'aaram.webp']) {
        assert.ok(assets.includes(path + name), name + ' missing from the walkthrough');
    }
});

test('ShotOps runtime thumbnails resolve on both walkthrough URLs', () => {
    const shots = JSON.parse(read('shots.js').replace(/^window\.SHOTS\s*=\s*/, '').replace(/;\s*$/, ''));
    assert.ok(shots.length);
    for (const { image } of shots) checkAsset(image);
});
