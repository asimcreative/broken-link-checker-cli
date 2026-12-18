// Extracts links from HTML without a DOM. A small tag scanner handles quoted
// attributes (including ones containing ">"), comments, and the raw text of
// <script> and <style>, which never contains real tags.

import { resolveUrl } from './url.js';

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const code = entity[1] === 'x' || entity[1] === 'X' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    const named = NAMED_ENTITIES[entity.toLowerCase()];
    return named ?? match;
  });
}

/** Calls onTag(name, attrs) for every start tag in the document. */
export function scanTags(html, onTag) {
  const lower = html.toLowerCase();
  const n = html.length;
  let i = 0;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    let j = lt + 1;
    if (!/[A-Za-z]/.test(html[j] || '')) {
      i = j;
      continue;
    }
    let nameEnd = j;
    while (nameEnd < n && !/[\s/>]/.test(html[nameEnd])) nameEnd++;
    const name = lower.slice(j, nameEnd);
    j = nameEnd;

    const attrs = {};
    while (j < n) {
      while (j < n && /[\s/]/.test(html[j])) j++;
      if (j >= n || html[j] === '>') break;
      const attrStart = j;
      while (j < n && !/[\s/>=]/.test(html[j])) j++;
      const attrName = lower.slice(attrStart, j);
      while (j < n && /\s/.test(html[j])) j++;
      let value = '';
      if (html[j] === '=') {
        j++;
        while (j < n && /\s/.test(html[j])) j++;
        const quote = html[j];
        if (quote === '"' || quote === "'") {
          const close = html.indexOf(quote, j + 1);
          const end = close === -1 ? n : close;
          value = html.slice(j + 1, end);
          j = end + 1;
        } else {
          const start = j;
          while (j < n && !/[\s>]/.test(html[j])) j++;
          value = html.slice(start, j);
        }
      }
      if (attrName && !(attrName in attrs)) attrs[attrName] = decodeEntities(value);
    }
    i = j + 1;
    onTag(name, attrs);

    if (name === 'script' || name === 'style' || name === 'textarea' || name === 'title') {
      const close = lower.indexOf(`</${name}`, i);
      i = close === -1 ? n : close;
    }
  }
}

/** Splits a srcset value into its URLs (descriptors are dropped). */
export function parseSrcset(value) {
  const urls = [];
  const s = String(value || '');
  const n = s.length;
  let i = 0;
  while (i < n) {
    while (i < n && (/\s/.test(s[i]) || s[i] === ',')) i++;
    if (i >= n) break;
    const start = i;
    while (i < n && !/\s/.test(s[i])) i++;
    let url = s.slice(start, i);
    if (/,+$/.test(url)) {
      url = url.replace(/,+$/, '');
    } else {
      let depth = 0;
      while (i < n) {
        const c = s[i++];
        if (c === '(') depth++;
        else if (c === ')') depth--;
        else if (c === ',' && depth <= 0) break;
      }
    }
    if (url) urls.push(url);
  }
  return urls;
}

// <link rel> values that load a resource into the page. Mixed content only
// applies to these; rel=canonical/alternate/next are just references.
const ASSET_RELS = new Set(['stylesheet', 'icon', 'shortcut', 'apple-touch-icon', 'apple-touch-icon-precomposed', 'mask-icon', 'preload', 'modulepreload', 'prefetch', 'manifest']);
// Hints that point at an origin, not a document. Checking them is noise.
const HINT_RELS = new Set(['preconnect', 'dns-prefetch']);

/**
 * Returns every checkable reference in the document:
 *   { url, tag, attr, kind: 'page' | 'asset' }   resolved http(s) URL
 *   { raw, tag, attr, kind, invalid: true }      unparseable value
 * Fragment-only and non-web links (mailto:, tel:, javascript:) are left out.
 */
export function extractLinks(html, pageUrl) {
  const found = [];
  let base = pageUrl;
  let baseSeen = false;

  const add = (raw, tag, attr, kind) => {
    const resolved = resolveUrl(raw, base);
    if (resolved.skip) return;
    if (resolved.invalid) found.push({ raw: resolved.raw, tag, attr, kind, invalid: true });
    else found.push({ url: resolved.url, tag, attr, kind });
  };

  scanTags(String(html || ''), (name, attrs) => {
    switch (name) {
      case 'base':
        if (!baseSeen && attrs.href) {
          baseSeen = true;
          try {
            base = new URL(attrs.href, pageUrl).href;
          } catch {
            // Keep the page URL as the base.
          }
        }
        break;
      case 'a':
      case 'area':
        if ('href' in attrs) add(attrs.href, name, 'href', 'page');
        break;
      case 'img':
        if (attrs.src) add(attrs.src, name, 'src', 'asset');
        if (attrs.srcset) for (const u of parseSrcset(attrs.srcset)) add(u, name, 'srcset', 'asset');
        break;
      case 'source':
        if (attrs.src) add(attrs.src, name, 'src', 'asset');
        if (attrs.srcset) for (const u of parseSrcset(attrs.srcset)) add(u, name, 'srcset', 'asset');
        break;
      case 'script':
      case 'iframe':
      case 'audio':
      case 'track':
      case 'embed':
        if (attrs.src) add(attrs.src, name, 'src', 'asset');
        break;
      case 'video':
        if (attrs.src) add(attrs.src, name, 'src', 'asset');
        if (attrs.poster) add(attrs.poster, name, 'poster', 'asset');
        break;
      case 'link': {
        if (!attrs.href) break;
        const rels = String(attrs.rel || '').toLowerCase().split(/\s+/).filter(Boolean);
        if (rels.some((r) => HINT_RELS.has(r))) break;
        add(attrs.href, name, 'href', rels.some((r) => ASSET_RELS.has(r)) ? 'asset' : 'page');
        if (attrs.imagesrcset) for (const u of parseSrcset(attrs.imagesrcset)) add(u, name, 'imagesrcset', 'asset');
        break;
      }
      default:
        break;
    }
  });

  return found;
}
