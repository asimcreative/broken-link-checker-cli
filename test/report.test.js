import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatReport, formatCsv, formatMarkdown, formatTable, chainText } from '../src/report.js';

const report = {
  startUrl: 'https://example.com/',
  startedAt: '2026-12-16T10:00:00.000Z',
  finishedAt: '2026-12-16T10:00:02.500Z',
  durationMs: 2500,
  stats: { pagesCrawled: 2, urlsChecked: 9, broken: 2, redirects: 1, mixedContent: 1, skipped: 1 },
  broken: [
    {
      url: 'https://example.com/missing',
      status: 404,
      error: null,
      finalUrl: 'https://example.com/missing',
      chain: [],
      referrers: [
        { page: 'https://example.com/', tag: 'a', attr: 'href' },
        { page: 'https://example.com/about', tag: 'a', attr: 'href' },
      ],
    },
    {
      url: 'https://down.example.net/',
      status: null,
      error: 'DNS lookup failed (down.example.net)',
      finalUrl: 'https://down.example.net/',
      chain: [],
      referrers: [{ page: 'https://example.com/', tag: 'img', attr: 'src' }],
    },
  ],
  redirects: [
    {
      url: 'http://example.com/blog',
      finalUrl: 'https://example.com/blog/',
      status: 200,
      chain: [
        { url: 'http://example.com/blog', status: 301, location: 'https://example.com/blog' },
        { url: 'https://example.com/blog', status: 308, location: 'https://example.com/blog/' },
      ],
      referrers: [{ page: 'https://example.com/', tag: 'a', attr: 'href' }],
    },
  ],
  mixedContent: [{ page: 'https://example.com/', url: 'http://cdn.example.com/x.js', tag: 'script', attr: 'src' }],
  skipped: [{ url: 'https://example.com/private', reason: 'robots.txt', referrers: [] }],
};

test('table lists broken links with referrers, redirects and a summary', () => {
  const text = formatTable(report);
  assert.match(text, /^Checked https:\/\/example.com\/ in 2\.5s: 2 pages crawled, 9 URLs checked/);
  assert.match(text, /BROKEN \(2\)\n  404  https:\/\/example.com\/missing\n       found on https:\/\/example.com\/ \(a href\)\n                https:\/\/example.com\/about \(a href\)/);
  assert.match(text, /ERR  https:\/\/down.example.net\/  DNS lookup failed/);
  assert.match(text, /REDIRECTS \(1\)\n  301  http:\/\/example.com\/blog -> https:\/\/example.com\/blog\//);
  assert.match(text, /MIXED CONTENT \(1\)/);
  assert.match(text, /SKIPPED BY ROBOTS.TXT \(1\)/);
  assert.match(text, /2 broken links, 1 redirect, 1 mixed content, 1 skipped\n$/);
  assert.doesNotMatch(text, /\u001b\[/, 'no colour codes unless asked');
  assert.match(formatTable(report, { color: true }), /\u001b\[31m/);
});

test('chainText shows every hop', () => {
  assert.equal(
    chainText(report.redirects[0]),
    '301 http://example.com/blog -> 308 https://example.com/blog -> 200 https://example.com/blog/',
  );
});

test('json is the full report', () => {
  assert.deepEqual(JSON.parse(formatReport(report, 'json')), report);
});

test('csv has one row per referrer and escapes values', () => {
  const csv = formatCsv(report);
  const lines = csv.trimEnd().split('\r\n');
  assert.equal(lines[0], 'type,status,url,final_url,error,found_on,tag,attr');
  assert.equal(lines[1], 'broken,404,https://example.com/missing,https://example.com/missing,,https://example.com/,a,href');
  assert.equal(lines[2], 'broken,404,https://example.com/missing,https://example.com/missing,,https://example.com/about,a,href');
  assert.match(lines[3], /^broken,,https:\/\/down.example.net\/,https:\/\/down.example.net\/,DNS lookup failed \(down.example.net\),/);
  assert.equal(lines.filter((l) => l.startsWith('redirect,')).length, 1);
  assert.equal(lines.filter((l) => l.startsWith('mixed_content,')).length, 1);
  assert.equal(lines.filter((l) => l.startsWith('skipped,')).length, 1);

  const tricky = formatCsv({ ...report, broken: [{ ...report.broken[0], url: 'https://example.com/a,"b"', error: '=cmd', referrers: [] }], redirects: [], mixedContent: [], skipped: [] });
  assert.match(tricky, /"https:\/\/example.com\/a,""b"""/);
  assert.match(tricky, /,'=cmd,/);
});

test('csv defuses every formula trigger (= + - @ tab CR) in every column', () => {
  const triggers = ['=', '+', '-', '@', '\t', '\r'];
  for (const ch of triggers) {
    const value = `${ch}HYPERLINK("http://evil.example")`;
    const item = { url: value, finalUrl: value, status: null, error: value, referrers: [{ page: value, tag: value, attr: value }] };
    const csv = formatCsv({ ...report, broken: [item], redirects: [], mixedContent: [], skipped: [] });
    const row = csv.trimEnd().split('\r\n').slice(1).join('\r\n');
    const cell = `'${value}`;
    const expected = /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
    assert.equal(row, ['broken', '', expected, expected, expected, expected, expected, expected].join(','), JSON.stringify(ch));
  }
  // Plain values are left alone.
  const plain = formatCsv({ ...report, broken: [{ ...report.broken[0], error: 'Timeout after 10000 ms', referrers: [] }], redirects: [], mixedContent: [], skipped: [] });
  assert.match(plain, /,Timeout after 10000 ms,/);
});

test('markdown renders tables and escapes pipes', () => {
  const text = formatMarkdown({ ...report, broken: [{ ...report.broken[0], url: 'https://example.com/a|b' }] });
  assert.match(text, /^# Link check report/);
  assert.match(text, /\| 2 \| 9 \| 2 \| 1 \| 1 \| 1 \|/);
  assert.match(text, /\| 404 \| https:\/\/example.com\/a\\\|b \|/);
  assert.match(text, /https:\/\/example.com\/ \(a href\)<br>https:\/\/example.com\/about \(a href\)/);
  assert.match(text, /\| 301 → 308 → 200 \|/);
  assert.match(formatMarkdown({ ...report, broken: [], stats: { ...report.stats, broken: 0 } }), /No broken links found\./);
});

test('unknown formats are rejected', () => {
  assert.throws(() => formatReport(report, 'xml'), /Unknown format "xml"/);
});
