// Publish only site files. Dependencies, backend source and build metadata
// stay out of the document root when Vercel installs the scheduler SDK.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const out = path.join(__dirname, 'output', 'public');
const entries = [
  'about', 'admin', 'assets', 'blog', 'contact', 'downloads', 'film-making', 'software-lab',
  '404.html', 'index.html', 'robots.txt', 'sitemap.xml', 'llms.txt', 'google33135f437e6700b1.html',
  'Final logo Day theme.png', 'Final logo Night theme.png',
  'analytics.js', 'collections.css', 'collections.js', 'home.css', 'home.js', 'script.js',
  'seo-pages.css', 'seo-pages.js', 'styles.css', 'support-form.css', 'support-form.js', 'visit-alerts.js',
];
for (const dir of [path.dirname(out), out]) {
  if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error('Unsafe build path');
}
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const entry of entries) {
  fs.cpSync(path.join(__dirname, entry), path.join(out, entry), {
    recursive: true,
    filter(file) { return !path.basename(file).startsWith('.') && !fs.lstatSync(file).isSymbolicLink(); },
  });
}
