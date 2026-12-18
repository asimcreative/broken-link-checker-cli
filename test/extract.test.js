import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractLinks, parseSrcset, decodeEntities, scanTags } from '../src/extract.js';

const page = 'https://example.com/docs/index.html';
const urls = (html) => extractLinks(html, page).map((l) => l.url);

test('extracts a, img, link and script references', () => {
  const html = `
    <a href="/about">About</a>
    <img src="logo.png" alt="">
    <link rel="stylesheet" href="https://cdn.example.net/site.css">
    <script src="/app.js"></script>`;
  assert.deepEqual(extractLinks(html, page), [
    { url: 'https://example.com/about', tag: 'a', attr: 'href', kind: 'page' },
    { url: 'https://example.com/docs/logo.png', tag: 'img', attr: 'src', kind: 'asset' },
    { url: 'https://cdn.example.net/site.css', tag: 'link', attr: 'href', kind: 'asset' },
    { url: 'https://example.com/app.js', tag: 'script', attr: 'src', kind: 'asset' },
  ]);
});

test('handles quoting styles, case and attributes containing ">"', () => {
  const html = `<A HREF=/one>1</A><a title="a > b" href='/two'>2</a><a data-x="1"href="/three">3</a>`;
  assert.deepEqual(urls(html), ['https://example.com/one', 'https://example.com/two', 'https://example.com/three']);
});

test('decodes entities in attribute values', () => {
  assert.deepEqual(urls('<a href="/search?q=a&amp;page=2">s</a>'), ['https://example.com/search?q=a&page=2']);
  assert.equal(decodeEntities('&#47;&#x2F;&lt;&unknown;'), '//<&unknown;');
});

test('ignores comments and tags inside script or style text', () => {
  const html = `
    <!-- <a href="/commented">x</a> -->
    <script>document.write('<a href="/from-js">x</a>')</script>
    <style>.x{background:url('<img src=/css.png>')}</style>
    <a href="/real">ok</a>`;
  assert.deepEqual(urls(html), ['https://example.com/real']);
});

test('skips fragment-only and non-web links, keeps invalid ones flagged', () => {
  const html = `
    <a href="#top">top</a><a href="mailto:hi@example.com">mail</a>
    <a href="tel:+923001234567">call</a><a href="javascript:void(0)">js</a>
    <a href="http://exa mple.com/">bad</a>`;
  const links = extractLinks(html, page);
  assert.equal(links.length, 1);
  assert.equal(links[0].invalid, true);
  assert.equal(links[0].raw, 'http://exa mple.com/');
});

test('parses srcset with descriptors and commas inside URLs', () => {
  assert.deepEqual(parseSrcset('a.jpg 1x, b.jpg 2x'), ['a.jpg', 'b.jpg']);
  assert.deepEqual(parseSrcset('small.jpg 480w,large.jpg 1080w'), ['small.jpg', 'large.jpg']);
  assert.deepEqual(parseSrcset(' /img/a,b.jpg 1x , /img/c.jpg'), ['/img/a,b.jpg', '/img/c.jpg']);
  // Per the HTML spec a comma without whitespace is part of the URL.
  assert.deepEqual(parseSrcset('one.jpg,two.jpg'), ['one.jpg,two.jpg']);
  assert.deepEqual(parseSrcset('one.jpg, two.jpg'), ['one.jpg', 'two.jpg']);
  assert.deepEqual(parseSrcset(''), []);
});

test('extracts srcset from img, source and link imagesrcset', () => {
  const html = `
    <picture><source srcset="/a.webp 1x, /a@2x.webp 2x" type="image/webp"><img src="/a.jpg" srcset="/a@2x.jpg 2x"></picture>
    <link rel="preload" as="image" href="/hero.jpg" imagesrcset="/hero-1.jpg 1x, /hero-2.jpg 2x">`;
  const links = extractLinks(html, page);
  assert.deepEqual(
    links.map((l) => `${l.tag}[${l.attr}] ${new URL(l.url).pathname}`),
    [
      'source[srcset] /a.webp',
      'source[srcset] /a@2x.webp',
      'img[src] /a.jpg',
      'img[srcset] /a@2x.jpg',
      'link[href] /hero.jpg',
      'link[imagesrcset] /hero-1.jpg',
      'link[imagesrcset] /hero-2.jpg',
    ],
  );
});

test('respects <base href> and drops connection hints', () => {
  const html = `
    <head><base href="https://static.example.com/v2/">
    <link rel="preconnect" href="https://fonts.gstatic.com">
    <link rel="dns-prefetch" href="//cdn.example.net">
    <link rel="canonical" href="/canonical"></head>
    <img src="img/x.png">`;
  assert.deepEqual(extractLinks(html, page), [
    { url: 'https://static.example.com/canonical', tag: 'link', attr: 'href', kind: 'page' },
    { url: 'https://static.example.com/v2/img/x.png', tag: 'img', attr: 'src', kind: 'asset' },
  ]);
});

test('scanTags survives unterminated markup', () => {
  const tags = [];
  scanTags('<a href="/x">ok</a><img src="/broken', (name, attrs) => tags.push([name, attrs]));
  assert.deepEqual(tags[0], ['a', { href: '/x' }]);
  assert.equal(tags[1][0], 'img');
});

test('extracts iframe, video, audio, track and embed sources as assets', () => {
  const html = `
    <iframe src="https://www.youtube.com/embed/abc" title="Video"></iframe>
    <video src="/media/intro.mp4" poster="/media/intro.jpg" controls>
      <source src="/media/intro.webm" type="video/webm">
      <track src="/media/intro.vtt" kind="captions">
    </video>
    <audio src="/media/talk.mp3"></audio>
    <embed src="/files/guide.pdf">`;
  assert.deepEqual(extractLinks(html, page), [
    { url: 'https://www.youtube.com/embed/abc', tag: 'iframe', attr: 'src', kind: 'asset' },
    { url: 'https://example.com/media/intro.mp4', tag: 'video', attr: 'src', kind: 'asset' },
    { url: 'https://example.com/media/intro.jpg', tag: 'video', attr: 'poster', kind: 'asset' },
    { url: 'https://example.com/media/intro.webm', tag: 'source', attr: 'src', kind: 'asset' },
    { url: 'https://example.com/media/intro.vtt', tag: 'track', attr: 'src', kind: 'asset' },
    { url: 'https://example.com/media/talk.mp3', tag: 'audio', attr: 'src', kind: 'asset' },
    { url: 'https://example.com/files/guide.pdf', tag: 'embed', attr: 'src', kind: 'asset' },
  ]);
});
