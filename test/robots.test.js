import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRobots, RobotsTxt, RobotsCache, productToken } from '../src/robots.js';

const UA = 'broken-link-checker-cli/1.0 (+https://github.com/asimcreative/broken-link-checker-cli)';
const url = (path) => `https://example.com${path}`;

test('productToken takes the name before the version', () => {
  assert.equal(productToken(UA), 'broken-link-checker-cli');
  assert.equal(productToken('Googlebot'), 'googlebot');
});

test('parses groups, rules, sitemaps and comments', () => {
  const { groups, sitemaps } = parseRobots(`
# comment line
User-agent: a
User-agent: B   # trailing comment
Disallow: /private
Allow: /private/ok
Crawl-delay: 2

Sitemap: https://example.com/sitemap.xml
User-agent: *
Disallow:
`);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].agents, ['a', 'b']);
  assert.equal(groups[0].rules.length, 2);
  assert.equal(groups[0].crawlDelay, 2);
  assert.deepEqual(groups[1].agents, ['*']);
  assert.equal(groups[1].rules.length, 0, 'empty Disallow adds no rule');
  assert.deepEqual(sitemaps, ['https://example.com/sitemap.xml']);
});

test('no robots.txt or an empty one allows everything', () => {
  const robots = new RobotsTxt('');
  assert.equal(robots.isAllowed(url('/anything'), UA), true);
});

test('Disallow blocks a path prefix', () => {
  const robots = new RobotsTxt('User-agent: *\nDisallow: /admin\n');
  assert.equal(robots.isAllowed(url('/admin'), UA), false);
  assert.equal(robots.isAllowed(url('/admin/users'), UA), false);
  assert.equal(robots.isAllowed(url('/administrator'), UA), false);
  assert.equal(robots.isAllowed(url('/about'), UA), true);
});

test('the longest matching rule wins', () => {
  const robots = new RobotsTxt('User-agent: *\nDisallow: /shop\nAllow: /shop/products\nDisallow: /shop/products/draft\n');
  assert.equal(robots.isAllowed(url('/shop/cart'), UA), false);
  assert.equal(robots.isAllowed(url('/shop/products/shoes'), UA), true);
  assert.equal(robots.isAllowed(url('/shop/products/draft-1'), UA), false);
});

test('Allow wins a tie between rules of the same length', () => {
  const robots = new RobotsTxt('User-agent: *\nDisallow: /page\nAllow: /page\n');
  assert.equal(robots.isAllowed(url('/page'), UA), true);
});

test('wildcards and the $ anchor', () => {
  const robots = new RobotsTxt('User-agent: *\nDisallow: /*.pdf$\nDisallow: /*?sort=\nAllow: /public/*.pdf$\n');
  assert.equal(robots.isAllowed(url('/files/report.pdf'), UA), false);
  assert.equal(robots.isAllowed(url('/files/report.pdf?download=1'), UA), true, '$ anchors the end');
  assert.equal(robots.isAllowed(url('/public/brochure.pdf'), UA), true);
  assert.equal(robots.isAllowed(url('/list?sort=price'), UA), false, 'query string is matched');
  assert.equal(robots.isAllowed(url('/list?page=2'), UA), true);
});

test('a group for our own user agent replaces the * group', () => {
  const text = 'User-agent: *\nDisallow: /\n\nUser-agent: Broken-Link-Checker-CLI\nDisallow: /tmp\n';
  const robots = new RobotsTxt(text);
  assert.equal(robots.isAllowed(url('/about'), UA), true);
  assert.equal(robots.isAllowed(url('/tmp/x'), UA), false);
  assert.equal(robots.isAllowed(url('/about'), 'SomeOtherBot/2.0'), false);
});

test('groups for the same agent are merged', () => {
  const text = 'User-agent: *\nDisallow: /a\n\nUser-agent: other\nDisallow: /\n\nUser-agent: *\nDisallow: /b\n';
  const robots = new RobotsTxt(text);
  assert.equal(robots.isAllowed(url('/a'), UA), false);
  assert.equal(robots.isAllowed(url('/b'), UA), false);
  assert.equal(robots.isAllowed(url('/c'), UA), true);
});

test('/robots.txt is always allowed and rules match encoded paths', () => {
  const robots = new RobotsTxt('User-agent: *\nDisallow: /\nAllow: /caf\u00e9\n');
  assert.equal(robots.isAllowed(url('/robots.txt'), UA), true);
  assert.equal(robots.isAllowed(url('/caf%C3%A9'), UA), true);
  assert.equal(robots.isAllowed(url('/other'), UA), false);
});

test('a rule with an emoji does not break the rest of the file', () => {
  const robots = new RobotsTxt('User-agent: *\nDisallow: /admin\nDisallow: /\u{1F600}\n');
  assert.equal(robots.isAllowed(url('/admin'), UA), false);
  assert.equal(robots.isAllowed(url('/%F0%9F%98%80'), UA), false);
  assert.equal(robots.isAllowed(url('/about'), UA), true);
});

test('percent-encoding matches in either letter case', () => {
  const robots = new RobotsTxt('User-agent: *\nDisallow: /caf%c3%a9\nDisallow: /a%2Fb\n');
  assert.equal(robots.isAllowed(url('/caf%C3%A9'), UA), false);
  assert.equal(robots.isAllowed(url('/a%2fb'), UA), false);
});

test('crawlDelay comes from the matching group', () => {
  const robots = new RobotsTxt('User-agent: *\nCrawl-delay: 1.5\nDisallow: /x\n');
  assert.equal(robots.crawlDelay(UA), 1.5);
  assert.equal(new RobotsTxt('').crawlDelay(UA), null);
});

test('RobotsCache fetches once per origin and handles errors', async () => {
  const calls = [];
  const responses = {
    'https://a.test/robots.txt': { status: 200, text: 'User-agent: *\nDisallow: /no\n' },
    'https://b.test/robots.txt': { status: 404, text: 'not found' },
    'https://c.test/robots.txt': { status: 503, text: '' },
  };
  const fetchText = async (u) => {
    calls.push(u);
    if (u.startsWith('https://d.test')) throw new Error('ECONNREFUSED');
    return responses[u];
  };
  const allow = new RobotsCache({ fetchText, userAgent: UA });
  assert.equal(await allow.isAllowed('https://a.test/no/1'), false);
  assert.equal(await allow.isAllowed('https://a.test/yes'), true);
  assert.equal(await allow.isAllowed('https://b.test/no'), true);
  assert.equal(await allow.isAllowed('https://c.test/x'), true);
  assert.equal(await allow.isAllowed('https://d.test/x'), true);
  assert.equal(calls.filter((c) => c.startsWith('https://a.test')).length, 1);

  const strict = new RobotsCache({ fetchText, userAgent: UA, onUnreachable: 'disallow' });
  assert.equal(await strict.isAllowed('https://c.test/x'), false);
  assert.equal(await strict.isAllowed('https://d.test/x'), false);
  assert.equal(await strict.isAllowed('https://b.test/x'), true);
});
