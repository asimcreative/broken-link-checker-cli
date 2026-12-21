import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHttp, DEFAULT_USER_AGENT, isSameSite } from '../src/http.js';
import { startServer, closedPort } from './helpers.js';

let server;
let flaky = 0;

before(async () => {
  server = await startServer((base) => ({
    '/ok': { body: 'fine' },
    '/missing': { status: 404 },
    '/head-not-allowed': (req, res) => {
      res.writeHead(req.method === 'HEAD' ? 405 : 200);
      res.end();
    },
    '/r1': { status: 301, headers: { location: '/r2' } },
    '/r2': { status: 302, headers: { location: `${base}/ok` } },
    '/loop-a': { status: 302, headers: { location: '/loop-b' } },
    '/loop-b': { status: 302, headers: { location: '/loop-a' } },
    '/slow': () => {
      // Never answers.
    },
    '/flaky': (req, res) => {
      flaky++;
      res.writeHead(flaky === 1 ? 503 : 200);
      res.end();
    },
    '/page.html': { body: '<a href="/x">x</a>' },
    '/file.pdf': { headers: { 'content-type': 'application/pdf' }, body: '%PDF' },
  }));
});

after(() => server.close());

test('HEAD success is reported without a GET', async () => {
  const http = createHttp({ retries: 0 });
  const result = await http.check(`${server.base}/ok`);
  assert.equal(result.status, 200);
  assert.equal(result.ok, true);
  assert.equal(result.method, 'HEAD');
  assert.equal(server.requests('/ok').length, 1);
});

test('sends the custom User-Agent', async () => {
  await createHttp({ retries: 0 }).check(`${server.base}/ok`);
  const last = server.requests('/ok').at(-1);
  assert.equal(last.headers['user-agent'], DEFAULT_USER_AGENT);
});

test('falls back to GET when HEAD is rejected', async () => {
  const result = await createHttp({ retries: 0 }).check(`${server.base}/head-not-allowed`);
  assert.equal(result.status, 200);
  assert.equal(result.ok, true);
  assert.equal(result.method, 'GET');
});

test('reports 404 as not ok after the GET fallback', async () => {
  const result = await createHttp({ retries: 0 }).check(`${server.base}/missing`);
  assert.equal(result.status, 404);
  assert.equal(result.ok, false);
  assert.deepEqual(server.requests('/missing').map((r) => r.method), ['HEAD', 'GET']);
});

test('follows and records redirect chains', async () => {
  const result = await createHttp({ retries: 0 }).check(`${server.base}/r1`);
  assert.equal(result.status, 200);
  assert.equal(result.finalUrl, `${server.base}/ok`);
  assert.deepEqual(
    result.chain.map((hop) => hop.status),
    [301, 302],
  );
  assert.equal(result.chain[0].location, `${server.base}/r2`);
});

test('detects redirect loops', async () => {
  const result = await createHttp({ retries: 0 }).check(`${server.base}/loop-a`);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'Redirect loop');
  assert.equal(result.chain.length, 2);
});

test('limits the number of redirects', async () => {
  const result = await createHttp({ retries: 0, maxRedirects: 1 }).check(`${server.base}/r1`);
  assert.equal(result.ok, false);
  assert.match(result.error, /More than 1 redirects/);
});

test('times out slow servers', async () => {
  const result = await createHttp({ retries: 0, timeout: 150 }).check(`${server.base}/slow`, { method: 'get' });
  assert.equal(result.ok, false);
  assert.equal(result.status, null);
  assert.equal(result.error, 'Timeout after 150 ms');
});

test('retries 5xx responses', async () => {
  const result = await createHttp({ retries: 2, retryDelay: 10 }).check(`${server.base}/flaky`);
  assert.equal(result.status, 200);
  assert.equal(flaky, 2);
});

test('reports refused connections without retrying', async () => {
  const port = await closedPort();
  const result = await createHttp({ retries: 3, retryDelay: 10 }).check(`http://127.0.0.1:${port}/`);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'Connection refused');
});

test('fetchPage returns HTML only for HTML documents', async () => {
  const http = createHttp({ retries: 0 });
  const page = await http.fetchPage(`${server.base}/page.html`);
  assert.equal(page.html, '<a href="/x">x</a>');
  const pdf = await http.fetchPage(`${server.base}/file.pdf`);
  assert.equal(pdf.ok, true);
  assert.equal(pdf.html, undefined);
});

test('fetchText returns status and body', async () => {
  const http = createHttp({ retries: 0 });
  assert.deepEqual(await http.fetchText(`${server.base}/ok`), { status: 200, text: 'fine' });
  assert.equal((await http.fetchText(`${server.base}/missing`)).status, 404);
});

test('describeError gives short single-line messages', async () => {
  const { describeError } = await import('../src/http.js');
  const wrap = (cause) => Object.assign(new TypeError('fetch failed'), { cause });
  const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  assert.equal(describeError(timeout, 5000), 'Timeout after 5000 ms');
  assert.equal(describeError(wrap(Object.assign(new Error('getaddrinfo ENOTFOUND nope.example'), { code: 'ENOTFOUND', hostname: 'nope.example' }))), 'DNS lookup failed (nope.example)');
  assert.equal(describeError(wrap(new AggregateError([Object.assign(new Error('connect ECONNREFUSED ::1:80'), { code: 'ECONNREFUSED' })]))), 'Connection refused');
  assert.equal(describeError(wrap(Object.assign(new Error('certificate has expired'), { code: 'CERT_HAS_EXPIRED' }))), 'TLS certificate has expired');
  assert.equal(describeError(wrap(Object.assign(new Error('line one\nline two'), { code: 'EPROTO' }))), 'EPROTO: line one');
  assert.equal(describeError(new Error('Redirect loop')), 'Redirect loop');
  assert.equal(describeError(new TypeError('bad port')), 'bad port');
});

test('isSameSite covers the usual start URL redirects but no other host', () => {
  assert.equal(isSameSite('https://example.com/', 'https://example.com/a'), true);
  assert.equal(isSameSite('http://example.com/', 'https://www.example.com/'), true);
  assert.equal(isSameSite('https://www.example.com/', 'https://example.com/'), true);
  assert.equal(isSameSite('https://example.com/', 'http://example.com/'), false);
  assert.equal(isSameSite('https://example.com/', 'https://cdn.example.com/'), false);
  assert.equal(isSameSite('https://example.com/', 'https://example.com:8443/'), false);
  assert.equal(isSameSite('https://example.com/', 'https://example.com.evil.test/'), false);
});
