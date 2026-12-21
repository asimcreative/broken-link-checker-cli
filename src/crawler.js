// Crawls a site from a start URL and checks every link it finds.
//
// Pages on the start origin are fetched with GET and parsed for links, up to
// maxDepth clicks away from the start URL and maxPages pages in total. Every
// other URL (assets, external links, pages past the limits) is checked once
// with HEAD, falling back to GET.

import { createHttp, DEFAULT_USER_AGENT } from './http.js';
import { createLimiter } from './limiter.js';
import { RobotsCache } from './robots.js';
import { extractLinks } from './extract.js';
import { normalizeStartUrl, originOf } from './url.js';

export const DEFAULTS = Object.freeze({
  maxDepth: 3,
  maxPages: 500,
  concurrency: 4,
  delay: 0,
  timeout: 10000,
  retries: 1,
  retryDelay: 500,
  method: 'head',
  skipExternal: false,
  exclude: [],
  headers: {},
  userAgent: DEFAULT_USER_AGENT,
  respectRobots: true,
  maxCrawlDelay: 10000,
});

/** An http:// resource loaded by an https:// page. Plain links do not count. */
export function isMixedContent(pageUrl, link) {
  return link.kind === 'asset' && pageUrl.startsWith('https:') && String(link.url).startsWith('http:');
}

/**
 * Adds a mixed content finding to the list, once per page, URL, tag and
 * attribute, however often the page repeats the element.
 */
export function addMixedContent(list, pageUrl, link) {
  if (!isMixedContent(pageUrl, link)) return;
  const { url, tag, attr } = link;
  if (list.some((m) => m.page === pageUrl && m.url === url && m.tag === tag && m.attr === attr)) return;
  list.push({ page: pageUrl, url, tag, attr });
}

function toRegExp(pattern) {
  return pattern instanceof RegExp ? pattern : new RegExp(pattern);
}

function byUrl(a, b) {
  return a.url < b.url ? -1 : a.url > b.url ? 1 : 0;
}

function sortRefs(list) {
  return [...list].sort((a, b) => (a.page === b.page ? a.tag.localeCompare(b.tag) : a.page < b.page ? -1 : 1));
}

export async function checkSite(options = {}) {
  const o = { ...DEFAULTS, ...options };
  const startUrl = normalizeStartUrl(o.url);
  // The crawl origin can change once: when the start URL redirects to
  // another origin (http to https, or example.com to www.example.com).
  let origin = originOf(startUrl);
  const exclude = (o.exclude || []).map(toRegExp);
  const emit = typeof o.onEvent === 'function' ? o.onEvent : () => {};
  const startedAt = new Date();

  const http = createHttp({
    userAgent: o.userAgent,
    timeout: o.timeout,
    retries: o.retries,
    retryDelay: o.retryDelay,
    headers: o.headers,
    headersFor: startUrl,
  });
  const limit = createLimiter({ concurrency: o.concurrency, delay: o.delay });
  const robots = o.respectRobots
    ? new RobotsCache({
        fetchText: (url) => limit(() => http.fetchText(url)),
        userAgent: o.userAgent,
        // A broken robots.txt should not hide an outage, so the links are
        // still checked and reported.
        onUnreachable: 'allow',
      })
    : null;

  if (robots) {
    const crawlDelay = (await robots.get(origin)).crawlDelay(o.userAgent);
    if (crawlDelay) {
      const ms = Math.min(crawlDelay * 1000, o.maxCrawlDelay);
      if (ms > o.delay) {
        limit.setDelay(ms);
        emit({ type: 'crawl-delay', ms });
      }
    }
  }

  const results = new Map();
  const scheduled = new Map();
  const refs = new Map();
  const invalid = new Map();
  const mixed = [];
  const crawled = new Set();
  const tasks = [];
  let pagesScheduled = 0;

  const isExcluded = (url) => exclude.some((re) => re.test(url));
  const allowed = async (url) => (robots ? robots.isAllowed(url) : true);

  function addRef(map, key, ref) {
    let list = map.get(key);
    if (!list) map.set(key, (list = []));
    if (!list.some((r) => r.page === ref.page && r.tag === ref.tag && r.attr === ref.attr)) list.push(ref);
  }

  function run(task, url) {
    tasks.push(
      task.catch((err) => {
        results.set(url, { url, status: null, ok: false, error: err.message, finalUrl: url, chain: [] });
      }),
    );
  }

  function schedulePage(url, depth) {
    if (scheduled.get(url) === 'page') return;
    if (pagesScheduled >= o.maxPages) {
      scheduleCheck(url);
      return;
    }
    scheduled.set(url, 'page');
    pagesScheduled++;
    run(crawl(url, depth), url);
  }

  function scheduleCheck(url) {
    if (scheduled.has(url)) return;
    scheduled.set(url, 'check');
    run(check(url), url);
  }

  async function skipIfDisallowed(url) {
    if (await allowed(url)) return false;
    results.set(url, { url, skipped: 'robots.txt' });
    emit({ type: 'skipped', url, reason: 'robots.txt' });
    return true;
  }

  async function check(url) {
    if (await skipIfDisallowed(url)) return;
    const result = await limit(() => http.check(url, { method: o.method }));
    // If the URL was upgraded to a crawled page meanwhile, its result wins.
    if (scheduled.get(url) === 'page' && results.has(url)) return;
    results.set(url, result);
    emit({ type: 'checked', result });
  }

  async function crawl(url, depth) {
    if (await skipIfDisallowed(url)) return;
    const { html, ...result } = await limit(() => http.fetchPage(url));
    results.set(url, result);
    emit({ type: 'page', result, depth });
    if (html === undefined) return;

    const pageUrl = result.finalUrl;
    if (url === startUrl && depth === 0 && result.chain.length > 0) {
      const target = originOf(pageUrl);
      if (target !== origin) {
        emit({ type: 'origin-changed', from: origin, to: target });
        origin = target;
      }
    }
    if (originOf(pageUrl) !== origin || crawled.has(pageUrl)) return;
    crawled.add(pageUrl);

    for (const link of extractLinks(html, pageUrl)) {
      const ref = { page: pageUrl, tag: link.tag, attr: link.attr };
      if (link.invalid) {
        addRef(invalid, link.raw, ref);
        continue;
      }
      addRef(refs, link.url, ref);
      addMixedContent(mixed, pageUrl, link);
      if (isExcluded(link.url)) continue;
      const internal = originOf(link.url) === origin;
      if (!internal && o.skipExternal) continue;
      if (internal && link.kind === 'page' && depth < o.maxDepth) schedulePage(link.url, depth + 1);
      else scheduleCheck(link.url);
    }
  }

  schedulePage(startUrl, 0);
  // Tasks schedule more tasks while they run, so walk the growing list.
  for (let i = 0; i < tasks.length; i++) await tasks[i];

  const broken = [];
  const redirects = [];
  const skipped = [];
  for (const [url, r] of results) {
    const referrers = sortRefs(refs.get(url) || []);
    if (r.skipped) {
      skipped.push({ url, reason: r.skipped, referrers });
    } else if (!r.ok) {
      broken.push({ url, status: r.status, error: r.error, finalUrl: r.finalUrl, chain: r.chain, referrers });
    } else if (r.chain.length > 0) {
      redirects.push({ url, finalUrl: r.finalUrl, status: r.status, chain: r.chain, referrers });
    }
  }
  for (const [raw, list] of invalid) {
    broken.push({ url: raw, status: null, error: 'Invalid URL', finalUrl: null, chain: [], referrers: sortRefs(list) });
  }
  broken.sort(byUrl);
  redirects.sort(byUrl);
  skipped.sort(byUrl);
  mixed.sort((a, b) => (a.page === b.page ? byUrl(a, b) : a.page < b.page ? -1 : 1));

  const finishedAt = new Date();
  return {
    startUrl,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt - startedAt,
    stats: {
      pagesCrawled: crawled.size,
      urlsChecked: [...results.values()].filter((r) => !r.skipped).length,
      broken: broken.length,
      redirects: redirects.length,
      mixedContent: mixed.length,
      skipped: skipped.length,
    },
    broken,
    redirects,
    mixedContent: mixed,
    skipped,
  };
}
