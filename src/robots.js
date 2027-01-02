// robots.txt parsing and matching (RFC 9309).
//
// - Records are grouped by consecutive User-agent lines.
// - The group whose user-agent equals our product token wins; groups with
//   the same token are merged. Otherwise the "*" groups apply.
// - Allow/Disallow paths support "*" wildcards and a trailing "$" anchor.
// - The longest matching rule wins. On a tie, Allow wins.
// - /robots.txt itself is always allowed.

const MAX_ROBOTS_BYTES = 512 * 1024;

export function productToken(userAgent) {
  return String(userAgent || '').split('/')[0].trim().toLowerCase();
}

function escapeRegExp(text) {
  return text.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

function compilePattern(path) {
  let pattern = path;
  let anchored = false;
  if (pattern.endsWith('$')) {
    anchored = true;
    pattern = pattern.slice(0, -1);
  }
  const body = pattern.split('*').map(escapeRegExp).join('.*');
  return new RegExp(`^${body}${anchored ? '$' : ''}`);
}

// Percent-encode characters that a server would see encoded, so a rule
// written as "/caf\u00e9" matches the request path "/caf%C3%A9". The "u" flag
// keeps emoji and other surrogate pairs whole, and existing escapes are
// upper-cased so "%c3%a9" and "%C3%A9" compare equal.
function encodePath(path) {
  return path
    .replace(/[^\x21-\x7e]/gu, (ch) => encodeURIComponent(ch))
    .replace(/%[0-9a-f]{2}/gi, (escape) => escape.toUpperCase());
}

export function parseRobots(text) {
  const groups = [];
  const sitemaps = [];
  let current = null;
  let collectingAgents = false;

  const body = String(text ?? '').slice(0, MAX_ROBOTS_BYTES).replace(/^\uFEFF/, '');
  for (const rawLine of body.split(/\r\n|\r|\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === 'user-agent') {
      if (!collectingAgents || !current) {
        current = { agents: [], rules: [], crawlDelay: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      collectingAgents = true;
      continue;
    }

    if (field === 'sitemap') {
      if (value) sitemaps.push(value);
      continue;
    }

    collectingAgents = false;
    if (!current) continue;

    if (field === 'allow' || field === 'disallow') {
      // An empty Disallow means "allow everything" and matches nothing.
      if (value === '') continue;
      const path = encodePath(value);
      current.rules.push({ allow: field === 'allow', path, regex: compilePattern(path) });
    } else if (field === 'crawl-delay') {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds >= 0) current.crawlDelay = seconds;
    }
  }

  return { groups, sitemaps };
}

export class RobotsTxt {
  constructor(text = '') {
    const { groups, sitemaps } = parseRobots(text);
    this.groups = groups;
    this.sitemaps = sitemaps;
  }

  /** Rules that apply to the given user agent, merged across groups. */
  groupFor(userAgent) {
    const token = productToken(userAgent);
    const own = this.groups.filter((g) => token && g.agents.includes(token));
    const chosen = own.length > 0 ? own : this.groups.filter((g) => g.agents.includes('*'));
    const rules = chosen.flatMap((g) => g.rules);
    const delays = chosen.map((g) => g.crawlDelay).filter((d) => d !== null);
    return { rules, crawlDelay: delays.length ? Math.max(...delays) : null };
  }

  isAllowed(url, userAgent) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return true;
    }
    if (parsed.pathname === '/robots.txt') return true;
    const target = encodePath(parsed.pathname + parsed.search);

    let best = null;
    for (const rule of this.groupFor(userAgent).rules) {
      if (!rule.regex.test(target)) continue;
      const length = rule.path.length;
      if (!best || length > best.length || (length === best.length && rule.allow && !best.allow)) {
        best = { length, allow: rule.allow };
      }
    }
    return best ? best.allow : true;
  }

  crawlDelay(userAgent) {
    return this.groupFor(userAgent).crawlDelay;
  }
}

/**
 * Fetches and caches robots.txt per origin.
 *
 * fetchText(url) must resolve to { status, text } and may throw on network
 * errors. A 4xx response means "no restrictions". A 5xx response or a
 * network error is treated according to onUnreachable ("allow" or
 * "disallow").
 */
export class RobotsCache {
  constructor({ fetchText, userAgent, onUnreachable = 'allow' }) {
    this.fetchText = fetchText;
    this.userAgent = userAgent;
    this.onUnreachable = onUnreachable;
    this.cache = new Map();
  }

  get(origin) {
    if (!this.cache.has(origin)) {
      this.cache.set(origin, this.load(origin));
    }
    return this.cache.get(origin);
  }

  async load(origin) {
    const blockAll = 'User-agent: *\nDisallow: /\n';
    try {
      const { status, text } = await this.fetchText(`${origin}/robots.txt`);
      if (status >= 200 && status < 300) return new RobotsTxt(text);
      if (status >= 400 && status < 500) return new RobotsTxt('');
      return new RobotsTxt(this.onUnreachable === 'disallow' ? blockAll : '');
    } catch {
      return new RobotsTxt(this.onUnreachable === 'disallow' ? blockAll : '');
    }
  }

  async isAllowed(url) {
    let origin;
    try {
      origin = new URL(url).origin;
    } catch {
      return true;
    }
    const robots = await this.get(origin);
    return robots.isAllowed(url, this.userAgent);
  }
}
