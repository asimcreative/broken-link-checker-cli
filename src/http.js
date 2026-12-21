// HTTP layer built on the global fetch. Redirects are followed by hand so
// every hop can be reported, and each request gets a timeout and retries.

export const DEFAULT_USER_AGENT =
  'broken-link-checker-cli/1.1 (+https://github.com/asimcreative/broken-link-checker-cli)';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Errors where a second request with another method cannot help.
const FATAL_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH']);

const TLS_MESSAGES = {
  CERT_HAS_EXPIRED: 'TLS certificate has expired',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'Self-signed TLS certificate',
  SELF_SIGNED_CERT_IN_CHAIN: 'Self-signed certificate in the TLS chain',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'Incomplete TLS certificate chain',
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'Incomplete TLS certificate chain',
  ERR_TLS_CERT_ALTNAME_INVALID: 'TLS certificate does not match the host name',
  ERR_SSL_WRONG_VERSION_NUMBER: 'TLS handshake failed (is the site served over plain http?)',
};

/** Short, single-line description of a fetch failure. */
export function describeError(err, timeout) {
  if (!err) return 'Unknown error';
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return `Timeout after ${timeout} ms`;
  let cause = err.cause;
  // Happy-eyeballs connections fail with an AggregateError (IPv6 + IPv4).
  if (cause && Array.isArray(cause.errors) && cause.errors.length > 0) cause = cause.errors[0];
  const firstLine = (text) => String(text || '').split('\n')[0].trim();
  if (!cause) return firstLine(err.message) || String(err);
  switch (cause.code) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return `DNS lookup failed (${cause.hostname || 'host not found'})`;
    case 'ECONNREFUSED':
      return 'Connection refused';
    case 'ECONNRESET':
      return 'Connection reset';
    case 'ETIMEDOUT':
    case 'UND_ERR_CONNECT_TIMEOUT':
      return 'Connection timed out';
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return 'Host unreachable';
    default:
      if (TLS_MESSAGES[cause.code]) return TLS_MESSAGES[cause.code];
      if (cause.code) return `${cause.code}: ${firstLine(cause.message)}`.replace(/: $/, '');
      return firstLine(cause.message) || firstLine(err.message);
  }
}

function errorCode(err) {
  return err?.cause?.code || err?.code || null;
}

async function discard(res) {
  try {
    await res.body?.cancel();
  } catch {
    // The body is not needed; ignore errors while closing it.
  }
}

async function readText(res, maxBytes) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    if (size >= maxBytes) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return Buffer.concat(chunks).toString('utf8');
}

function retryAfterMs(res) {
  const header = res.headers.get('retry-after');
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : date - Date.now();
}

export function isHtml(contentType) {
  return /\b(text\/html|application\/xhtml\+xml)\b/i.test(contentType || '');
}

/**
 * True when url belongs to the same site as siteUrl, so custom headers such
 * as Authorization or Cookie may be sent to it: the same origin, or the usual
 * redirect targets of a start URL (http to https, with or without "www.") on
 * the default ports. Never from https down to http.
 */
export function isSameSite(siteUrl, url) {
  const a = new URL(siteUrl);
  const b = new URL(url);
  if (a.origin === b.origin) return true;
  if (a.port || b.port || (a.protocol === 'https:' && b.protocol === 'http:')) return false;
  const bare = (host) => host.replace(/^www\./, '');
  return bare(a.hostname) === bare(b.hostname);
}

export function createHttp({
  userAgent = DEFAULT_USER_AGENT,
  timeout = 10000,
  retries = 1,
  retryDelay = 500,
  maxRedirects = 10,
  headers = {},
  // Custom headers are only sent to this site. null sends them everywhere.
  headersFor = null,
  maxBodyBytes = 5 * 1024 * 1024,
} = {}) {
  const publicHeaders = { 'user-agent': headers['user-agent'] ?? userAgent };
  const siteHeaders = { ...publicHeaders, ...headers };
  const headersTo = (url) => (headersFor === null || isSameSite(headersFor, url) ? siteHeaders : publicHeaders);

  async function send(url, method, accept) {
    let attempt = 0;
    for (;;) {
      try {
        const res = await fetch(url, {
          method,
          redirect: 'manual',
          headers: { accept, ...headersTo(url) },
          signal: AbortSignal.timeout(timeout),
        });
        const retryable = res.status === 429 || res.status >= 500;
        if (retryable && attempt < retries) {
          attempt++;
          const hinted = retryAfterMs(res);
          await discard(res);
          await sleep(Math.min(Math.max(hinted ?? retryDelay * attempt, 0), 30000));
          continue;
        }
        return res;
      } catch (err) {
        if (attempt < retries && !FATAL_CODES.has(errorCode(err))) {
          attempt++;
          await sleep(retryDelay * attempt);
          continue;
        }
        throw err;
      }
    }
  }

  // Follows redirects manually. Resolves to { res, finalUrl, chain } where
  // chain lists every redirect hop as { url, status, location }.
  async function follow(url, method, accept = '*/*') {
    const chain = [];
    let current = url;
    let currentMethod = method;
    for (;;) {
      const res = await send(current, currentMethod, accept);
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        await discard(res);
        let next;
        try {
          next = new URL(location, current);
        } catch {
          const err = new Error(`Invalid redirect location: ${location}`);
          err.code = 'BAD_REDIRECT';
          throw Object.assign(err, { chain });
        }
        next.hash = '';
        chain.push({ url: current, status: res.status, location: next.href });
        if (next.protocol !== 'http:' && next.protocol !== 'https:') {
          const err = new Error(`Redirect to unsupported scheme ${next.protocol}`);
          err.code = 'BAD_REDIRECT';
          throw Object.assign(err, { chain });
        }
        if (next.href === url || chain.some((hop) => hop.url === next.href)) {
          const err = new Error('Redirect loop');
          err.code = 'REDIRECT_LOOP';
          throw Object.assign(err, { chain });
        }
        if (chain.length >= maxRedirects) {
          const err = new Error(`More than ${maxRedirects} redirects`);
          err.code = 'TOO_MANY_REDIRECTS';
          throw Object.assign(err, { chain });
        }
        if (res.status === 303 && currentMethod !== 'HEAD') currentMethod = 'GET';
        current = next.href;
        continue;
      }
      return { res, finalUrl: current, chain };
    }
  }

  function failure(url, err, method) {
    return {
      url,
      status: null,
      ok: false,
      error: describeError(err, timeout),
      finalUrl: url,
      chain: err?.chain || [],
      method,
    };
  }

  function success(url, outcome, method) {
    const { res, finalUrl, chain } = outcome;
    return {
      url,
      status: res.status,
      ok: res.status < 400,
      error: null,
      finalUrl,
      chain,
      method,
      contentType: res.headers.get('content-type') || '',
    };
  }

  /**
   * Checks a URL with HEAD, falling back to GET when HEAD fails or returns
   * an error status (many servers answer HEAD with 403, 404 or 405).
   */
  async function check(url, { method = 'head' } = {}) {
    if (method === 'head') {
      try {
        const outcome = await follow(url, 'HEAD');
        await discard(outcome.res);
        if (outcome.res.status < 400) return success(url, outcome, 'HEAD');
      } catch (err) {
        const code = errorCode(err);
        if (FATAL_CODES.has(code) || err.code === 'REDIRECT_LOOP' || err.code === 'TOO_MANY_REDIRECTS') {
          return failure(url, err, 'HEAD');
        }
      }
    }
    try {
      const outcome = await follow(url, 'GET');
      await discard(outcome.res);
      return success(url, outcome, 'GET');
    } catch (err) {
      return failure(url, err, 'GET');
    }
  }

  /** GETs a page and returns its HTML body when it is an HTML document. */
  async function fetchPage(url) {
    try {
      const outcome = await follow(url, 'GET', 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5');
      const result = success(url, outcome, 'GET');
      if (result.ok && isHtml(result.contentType)) {
        result.html = await readText(outcome.res, maxBodyBytes);
      } else {
        await discard(outcome.res);
      }
      return result;
    } catch (err) {
      return failure(url, err, 'GET');
    }
  }

  /** Plain GET used for robots.txt. Follows redirects. */
  async function fetchText(url) {
    const { res } = await follow(url, 'GET', 'text/plain,*/*;q=0.5');
    const text = res.status < 300 ? await readText(res, 512 * 1024) : (await discard(res), '');
    return { status: res.status, text };
  }

  return { check, fetchPage, fetchText };
}
