import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const rankings = require('../api/_lib/rankings.js');
const root = new URL('../', import.meta.url);
const publicPages = [
  'index.html',
  'watch.html',
  'play.html',
  'patch-bay.html',
  'raid-relay.html',
  'emotes.html',
  'setup.html',
  'about.html',
  'links/index.html',
];

const site = 'https://ilyynina.com';

test('public HTML pages have release metadata, favicons, analytics, and valid local refs', async () => {
  const sitemap = await readFile(new URL('sitemap.xml', root), 'utf8');
  for (const page of publicPages) {
    const html = await readFile(new URL(page, root), 'utf8');
    assert.doesNotMatch(html, /noindex|nofollow|Prototype for a pitch/i, page + ' should allow indexing');
    assert.match(html, /rel="icon" href="favicon\.ico"/, page + ' needs favicon.ico');
    assert.match(html, /rel="icon" type="image\/svg\+xml" href="favicon\.svg"/, page + ' needs favicon.svg');
    assert.match(html, /rel="apple-touch-icon" href="apple-touch-icon\.png"/, page + ' needs apple-touch-icon');
    assert.match(html, /property="og:title"/, page + ' needs og:title');
    assert.match(html, /name="twitter:card"/, page + ' needs twitter:card');
    assert.match(html, /\/_vercel\/insights\/script\.js/, page + ' needs Vercel insights');

    // Link previews need absolute URLs on the canonical domain, and the image must ship.
    const canonical = html.match(/<link rel="canonical" href="([^"]+)">/)?.[1];
    assert.ok(canonical?.startsWith(site + '/'), page + ' needs a canonical URL on ' + site);
    assert.match(html, new RegExp('property="og:url" content="' + canonical + '"'), page + ' og:url should match canonical');
    assert.ok(sitemap.includes('<loc>' + canonical + '</loc>'), page + ' should be listed in sitemap.xml');
    for (const meta of ['og:image', 'twitter:image']) {
      const image = html.match(new RegExp('(?:property|name)="' + meta + '" content="([^"]+)"'))?.[1];
      assert.ok(image?.startsWith(site + '/assets/'), page + ' ' + meta + ' should be absolute');
      await access(new URL(image.slice(site.length + 1), root));
    }
    assert.match(html, /property="og:image:alt" content="[^"]+"/, page + ' needs og:image:alt');

    for (const [, attr, target] of html.matchAll(/\b(href|src)="([^"]+)"/g)) {
      if (target.startsWith('http') || target.startsWith('#') || target.startsWith('/api/') || target.startsWith('/_vercel/')) continue;
      const clean = target.split('#')[0].split('?')[0];
      if (!clean) continue;
      const resolved = clean.startsWith('/') ? clean.slice(1) : clean === 'links/' ? 'links/index.html' : clean;
      if (clean.startsWith('links/#')) continue;
      await access(new URL(resolved, root));
    }
  }
});

test('release config includes robots.txt, 404.html, clean Vercel rewrites, and security headers', async () => {
  const robots = await readFile(new URL('robots.txt', root), 'utf8');
  assert.match(robots, /Allow:\s*\//);
  assert.match(robots, /Disallow:\s*\/api\//);
  assert.match(robots, /Sitemap:\s*https:\/\/ilyynina\.com\/sitemap\.xml/);

  const notFound = await readFile(new URL('404.html', root), 'utf8');
  assert.match(notFound, /name="robots" content="noindex"/);

  const vercel = JSON.parse(await readFile(new URL('vercel.json', root), 'utf8'));
  const rewrites = new Map(vercel.rewrites.map(r => [r.source, r.destination]));
  for (const slug of ['play', 'watch', 'emotes', 'setup', 'about', 'patch-bay', 'raid-relay']) {
    assert.equal(rewrites.get('/' + slug), '/' + slug + '.html');
  }
  const allHeaders = vercel.headers.flatMap(h => h.headers.map(item => item.key));
  for (const key of ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Permissions-Policy']) {
    assert.ok(allHeaders.includes(key), 'Missing header ' + key);
  }

  const siteJs = await readFile(new URL('js/site.js', root), 'utf8');
  assert.doesNotMatch(siteJs, /Prototype - not yet official/i);
});

test('standings handles missing profile hashes gracefully', async t => {
  const prev = { KV_REST_API_URL: process.env.KV_REST_API_URL, KV_REST_API_TOKEN: process.env.KV_REST_API_TOKEN };
  process.env.KV_REST_API_URL = 'https://redis.example';
  process.env.KV_REST_API_TOKEN = 'test-token';
  t.after(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ result: [[[null, '1500', 1]], '0', 0] }));
  const board = await rankings.raidBoard(null, '2026-11-30', 'day');
  assert.deepEqual(board.rows, [{ login: '', name: 'Player', score: 1500, rank: 1 }]);
});
