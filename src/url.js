// URL helpers shared by the extractor and the crawler.

// Schemes that point at something other than a web resource. Links using
// them are ignored instead of being reported as broken.
const NON_HTTP_SCHEME = /^(mailto|tel|sms|callto|skype|whatsapp|geo|javascript|data|blob|about|file|ftp|chrome|intent|market):/i;

/**
 * Resolve a raw attribute value against a base URL.
 *
 * Returns one of:
 *   { url }              an absolute http(s) URL without the #fragment
 *   { skip: true }       empty, fragment-only or non-web link (mailto:, tel:, ...)
 *   { invalid: true }    the value cannot be parsed as a URL at all
 */
export function resolveUrl(raw, base) {
  const value = String(raw ?? '').trim();
  if (value === '' || value.startsWith('#')) return { skip: true };
  if (NON_HTTP_SCHEME.test(value)) return { skip: true };

  let parsed;
  try {
    parsed = new URL(value, base);
  } catch {
    return { invalid: true, raw: value };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { skip: true };
  }
  parsed.hash = '';
  return { url: parsed.href };
}

/**
 * Turn user input into a start URL. "example.com" becomes
 * "https://example.com/". Throws on anything that is not http(s).
 */
export function normalizeStartUrl(input) {
  let value = String(input ?? '').trim();
  if (!value) throw new Error('A start URL is required');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `https://${value}`;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`Not a valid URL: ${input}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Only http and https URLs can be checked: ${input}`);
  }
  parsed.hash = '';
  return parsed.href;
}

export function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export function isSameOrigin(a, b) {
  const oa = originOf(a);
  return oa !== null && oa === originOf(b);
}
