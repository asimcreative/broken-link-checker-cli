import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveUrl, normalizeStartUrl, isSameOrigin } from '../src/url.js';

const base = 'https://example.com/blog/post/';

test('resolves relative links against the page URL', () => {
  assert.deepEqual(resolveUrl('../about', base), { url: 'https://example.com/blog/about' });
  assert.deepEqual(resolveUrl('/contact?x=1', base), { url: 'https://example.com/contact?x=1' });
  assert.deepEqual(resolveUrl('img/a.png', base), { url: 'https://example.com/blog/post/img/a.png' });
  assert.deepEqual(resolveUrl('//cdn.example.net/a.js', base), { url: 'https://cdn.example.net/a.js' });
});

test('drops the fragment so each document is checked once', () => {
  assert.deepEqual(resolveUrl('/page#section', base), { url: 'https://example.com/page' });
});

test('skips fragment-only, empty and non-web links', () => {
  for (const raw of ['', '   ', '#top', 'mailto:a@example.com', 'tel:+92300', 'javascript:void(0)', 'data:image/png;base64,AA', 'ftp://example.com/x']) {
    assert.deepEqual(resolveUrl(raw, base), { skip: true }, raw);
  }
});

test('flags values that cannot be parsed', () => {
  assert.equal(resolveUrl('http://exa mple.com/', base).invalid, true);
  assert.equal(resolveUrl('https://[::1', base).invalid, true);
});

test('normalizeStartUrl adds https and rejects other schemes', () => {
  assert.equal(normalizeStartUrl('example.com'), 'https://example.com/');
  assert.equal(normalizeStartUrl('http://example.com/a#b'), 'http://example.com/a');
  assert.throws(() => normalizeStartUrl('ftp://example.com'), /Only http and https/);
  assert.throws(() => normalizeStartUrl(''), /required/);
});

test('isSameOrigin compares scheme, host and port', () => {
  assert.equal(isSameOrigin('https://example.com/a', 'https://example.com/b'), true);
  assert.equal(isSameOrigin('https://example.com/a', 'http://example.com/a'), false);
  assert.equal(isSameOrigin('https://example.com/a', 'https://www.example.com/a'), false);
  assert.equal(isSameOrigin('https://example.com:8443/', 'https://example.com/'), false);
});
