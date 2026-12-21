import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { addMixedContent, checkSite, isMixedContent } from '../src/crawler.js';
import { startServer } from './helpers.js';

let site;
let external;

const html = (body) => `<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;

before(async () => {
  external = await startServer(() => ({
    '/ok': { body: 'external ok' },
    '/gone': { status: 410 },
  }));
  site = await startServer((base) => ({
    '/robots.txt': { headers: { 'content-type': 'text/plain' }, body: 'User-agent: *\nDisallow: /private\n' },
    '/': {
      body: html(`
        <a href="/about">About</a>
        <a href="/missing">Missing page</a>
        <a href="/old">Old URL</a>
        <a href="/private/report">Private</a>
        <a href="${external.base}/ok">Partner</a>
        <a href="${external.base}/gone">Dead partner</a>
        <a href="mailto:info@example.com">Mail</a>
        <a href="http://exa mple.com/">Typo</a>
        <img src="/logo.png" srcset="/logo@2x.png 2x, /missing@3x.png 3x">
        <link rel="stylesheet" href="/site.css">
        <script src="/app.js"></script>`),
    },
    '/about': { body: html('<a href="/">Home</a><a href="/deep/1">Deeper</a><a href="/missing">Missing again</a>') },
    '/deep/1': { body: html('<a href="/deep/2">2</a>') },
    '/deep/2': { body: html('<a href="/deep/3">3</a>') },
    '/deep/3': { body: html('<a href="/deep/4-broken">4</a>') },
    '/old': { status: 301, headers: { location: `${base}/new` } },
    '/new': { body: html('<p>new</p>') },
    '/private/report': { body: html('secret') },
    '/logo.png': { headers: { 'content-type': 'image/png' }, body: 'png' },
    '/logo@2x.png': { headers: { 'content-type': 'image/png' }, body: 'png' },
    '/site.css': { headers: { 'content-type': 'text/css' }, body: '' },
    '/app.js': { headers: { 'content-type': 'text/javascript' }, body: '' },
  }));
});

after(async () => {
  await site.close();
  await external.close();
});

const fast = { retries: 0, timeout: 3000 };
const brokenUrls = (report) => report.broken.map((b) => b.url.replace(site.base, '').replace(external.base, 'EXT')).sort();

test('finds broken pages, assets and external links with their referrers', async () => {
  // /deep/3 is four clicks from the start page.
  const report = await checkSite({ url: site.base, ...fast, maxDepth: 4 });
  assert.deepEqual(brokenUrls(report), ['/deep/4-broken', '/missing', '/missing@3x.png', 'EXT/gone', 'http://exa mple.com/'].sort());

  const missing = report.broken.find((b) => b.url === `${site.base}/missing`);
  assert.equal(missing.status, 404);
  assert.deepEqual(
    missing.referrers.map((r) => r.page),
    [`${site.base}/`, `${site.base}/about`],
  );

  const srcset = report.broken.find((b) => b.url.endsWith('/missing@3x.png'));
  assert.deepEqual(srcset.referrers, [{ page: `${site.base}/`, tag: 'img', attr: 'srcset' }]);

  const typo = report.broken.find((b) => b.url === 'http://exa mple.com/');
  assert.equal(typo.error, 'Invalid URL');
  assert.equal(report.stats.broken, 5);
});

test('reports redirect chains', async () => {
  const report = await checkSite({ url: site.base, ...fast });
  assert.equal(report.redirects.length, 1);
  const [redirect] = report.redirects;
  assert.equal(redirect.url, `${site.base}/old`);
  assert.equal(redirect.finalUrl, `${site.base}/new`);
  assert.deepEqual(redirect.chain.map((h) => h.status), [301]);
});

test('respects robots.txt unless told otherwise', async () => {
  const polite = await checkSite({ url: site.base, ...fast });
  assert.deepEqual(polite.skipped.map((s) => s.url), [`${site.base}/private/report`]);
  assert.equal(site.requests('/private/report').length, 0);

  const rude = await checkSite({ url: site.base, ...fast, respectRobots: false });
  assert.equal(rude.skipped.length, 0);
  assert.equal(site.requests('/private/report').length, 1);
});

test('maxDepth limits how far pages are crawled', async () => {
  const deflt = await checkSite({ url: site.base, ...fast });
  assert.equal(brokenUrls(deflt).includes('/deep/4-broken'), false, 'default depth 3 stops before /deep/3 is parsed');
  const shallow = await checkSite({ url: site.base, ...fast, maxDepth: 1 });
  // /deep/1 is checked but not parsed, so /deep/4-broken is never found.
  assert.equal(brokenUrls(shallow).includes('/deep/4-broken'), false);
  assert.equal(shallow.stats.pagesCrawled, 3, '/, /about and /new');
});

test('maxPages caps the number of crawled pages', async () => {
  const report = await checkSite({ url: site.base, ...fast, maxPages: 1 });
  assert.equal(report.stats.pagesCrawled, 1);
  assert.ok(brokenUrls(report).includes('/missing'), 'links on the first page are still checked');
});

test('skipExternal and exclude patterns leave URLs unchecked', async () => {
  const before = external.log.length;
  const report = await checkSite({ url: site.base, ...fast, maxDepth: 4, skipExternal: true, exclude: ['missing'] });
  assert.equal(external.log.length, before, 'no request to the external host');
  assert.deepEqual(brokenUrls(report), ['/deep/4-broken', 'http://exa mple.com/']);
});

test('a dead start URL is reported as broken', async () => {
  const report = await checkSite({ url: `${site.base}/nope`, ...fast });
  assert.equal(report.stats.pagesCrawled, 0);
  assert.equal(report.broken.length, 1);
  assert.equal(report.broken[0].status, 404);
});

test('emits progress events', async () => {
  const events = [];
  await checkSite({ url: site.base, ...fast, maxDepth: 0, onEvent: (e) => events.push(e.type) });
  assert.ok(events.includes('page'));
  assert.ok(events.includes('checked'));
  assert.ok(events.includes('skipped'));
});

test('follows a start URL that redirects to another origin', async () => {
  const entry = await startServer(() => ({
    '/': { status: 301, headers: { location: `${site.base}/about` } },
  }));
  try {
    const events = [];
    const report = await checkSite({ url: entry.base, ...fast, maxDepth: 1, onEvent: (e) => events.push(e) });
    assert.ok(report.stats.pagesCrawled >= 2, 'links on the redirect target are crawled');
    assert.ok(brokenUrls(report).includes('/missing'));
    assert.deepEqual(events.find((e) => e.type === 'origin-changed'), { type: 'origin-changed', from: entry.base, to: site.base });
  } finally {
    await entry.close();
  }
});

test('isMixedContent only flags http assets on https pages', () => {
  const page = 'https://example.com/';
  assert.equal(isMixedContent(page, { url: 'http://cdn.example.com/a.js', kind: 'asset' }), true);
  assert.equal(isMixedContent(page, { url: 'http://partner.example.com/', kind: 'page' }), false);
  assert.equal(isMixedContent(page, { url: 'https://cdn.example.com/a.js', kind: 'asset' }), false);
  assert.equal(isMixedContent('http://example.com/', { url: 'http://cdn.example.com/a.js', kind: 'asset' }), false);
});

test('custom headers are not sent to external hosts, also not through a redirect', async () => {
  const other = await startServer(() => ({ '/partner': { body: 'ok' }, '/landing': { body: 'ok' } }));
  const own = await startServer(() => ({
    '/': { body: html(`<a href="${other.base}/partner">Partner</a><a href="/go">Go</a><a href="/about">About</a>`) },
    '/about': { body: html('about') },
    '/go': { status: 302, headers: { location: `${other.base}/landing` } },
  }));
  try {
    const report = await checkSite({ url: own.base, retries: 0, userAgent: 'test-agent/1.0', headers: { authorization: 'Basic c2VjcmV0', cookie: 'sid=1' } });
    assert.equal(report.broken.length, 0);
    assert.ok(own.log.length > 0 && own.log.every((r) => r.headers.authorization === 'Basic c2VjcmV0' && r.headers.cookie === 'sid=1'));
    assert.equal(other.requests('/partner').length, 1);
    assert.equal(other.requests('/landing').length, 1);
    assert.deepEqual(other.log.filter((r) => r.headers.authorization || r.headers.cookie), []);
    assert.ok(other.log.every((r) => r.headers['user-agent'] === 'test-agent/1.0'));
  } finally {
    await own.close();
    await other.close();
  }
});

test('mixed content is listed once per page, however often the element is repeated', () => {
  const list = [];
  const icon = { url: 'http://cdn.example.com/star.png', tag: 'img', attr: 'src', kind: 'asset' };
  for (let i = 0; i < 5; i++) addMixedContent(list, 'https://example.com/', icon);
  addMixedContent(list, 'https://example.com/about/', icon);
  addMixedContent(list, 'https://example.com/', { ...icon, attr: 'srcset' });
  addMixedContent(list, 'https://example.com/', { ...icon, url: 'https://cdn.example.com/star.png' });
  assert.deepEqual(list, [
    { page: 'https://example.com/', url: icon.url, tag: 'img', attr: 'src' },
    { page: 'https://example.com/about/', url: icon.url, tag: 'img', attr: 'src' },
    { page: 'https://example.com/', url: icon.url, tag: 'img', attr: 'srcset' },
  ]);
});
