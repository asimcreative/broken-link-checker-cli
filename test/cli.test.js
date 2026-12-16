import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, parseCli } from '../src/cli.js';
import { startServer } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/broken-link-checker-cli.js', import.meta.url));

let healthy;
let broken;

before(async () => {
  healthy = await startServer(() => ({
    '/': { body: '<a href="/a">a</a><img src="/i.png">' },
    '/a': { body: '<a href="/">home</a>' },
    '/i.png': { headers: { 'content-type': 'image/png' }, body: 'x' },
  }));
  broken = await startServer(() => ({
    '/': { body: '<a href="/gone">gone</a><a href="/moved">moved</a>' },
    '/moved': { status: 301, headers: { location: '/' } },
  }));
});

after(async () => {
  await healthy.close();
  await broken.close();
});

function capture() {
  const io = { out: '', err: '', env: {} };
  io.stdout = { write: (s) => (io.out += s), isTTY: false };
  io.stderr = { write: (s) => (io.err += s) };
  return io;
}

test('exit code 0 and a clean table for a healthy site', async () => {
  const io = capture();
  const code = await main([healthy.base, '--retries', '0'], io);
  assert.equal(code, 0);
  assert.match(io.out, /2 pages crawled, 3 URLs checked/);
  assert.match(io.out, /0 broken links, 0 redirects, 0 mixed content, 0 skipped/);
});

test('exit code 1 when broken links are found', async () => {
  const io = capture();
  const code = await main([broken.base, '--retries', '0'], io);
  assert.equal(code, 1);
  assert.match(io.out, /BROKEN \(1\)\n  404  http:\/\/127\.0\.0\.1:\d+\/gone/);
  assert.match(io.out, /REDIRECTS \(1\)/);
});

test('--hide-redirects and --format json', async () => {
  const io = capture();
  await main([broken.base, '--retries', '0', '--hide-redirects', '-f', 'json'], io);
  const report = JSON.parse(io.out);
  assert.equal(report.stats.broken, 1);
  assert.equal(report.stats.redirects, 0);
  assert.deepEqual(report.redirects, []);
});

test('--output writes the report and prints a summary to stderr', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'blc-'));
  try {
    const file = join(dir, 'links.md');
    const io = capture();
    const code = await main([broken.base, '--retries', '0', '-f', 'markdown', '-o', file], io);
    assert.equal(code, 1);
    assert.equal(io.out, '');
    assert.match(io.err, /1 broken link, 1 redirect, 0 mixed content, 0 skipped\. Report written to/);
    assert.match(readFileSync(file, 'utf8'), /^# Link check report/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--verbose logs each request to stderr', async () => {
  const io = capture();
  await main([healthy.base, '--retries', '0', '--verbose'], io);
  assert.match(io.err, /^200  GET  http:\/\/127\.0\.0\.1:\d+\/$/m);
  assert.match(io.err, /^200  HEAD http:\/\/127\.0\.0\.1:\d+\/i\.png$/m);
});

test('--header and --user-agent are sent with requests', async () => {
  const io = capture();
  await main([healthy.base, '--retries', '0', '-H', 'Authorization: Basic dXNlcjpwYXNz', '--user-agent', 'agency-audit/2.0'], io);
  const last = healthy.log.at(-1);
  assert.equal(last.headers.authorization, 'Basic dXNlcjpwYXNz');
  assert.equal(last.headers['user-agent'], 'agency-audit/2.0');
});

test('usage errors exit with code 2', async () => {
  for (const args of [[], ['a', 'b'], ['x', '-f', 'xml'], ['x', '-c', '0'], ['x', '--method', 'post'], ['x', '-e', '(['], ['x', '-H', 'nocolon'], ['--nope']]) {
    const io = capture();
    assert.equal(await main(args, io), 2, args.join(' '));
    assert.match(io.err, /^error: /);
  }
});

test('--help and --version', async () => {
  const io = capture();
  assert.equal(await main(['--help'], io), 0);
  assert.match(io.out, /Usage:\n  broken-link-checker-cli <url> \[options\]/);
  const v = capture();
  assert.equal(await main(['-v'], v), 0);
  assert.equal(v.out, '1.0.1\n');
});

test('parseCli applies defaults', () => {
  const o = parseCli(['example.com']);
  assert.equal(o.maxDepth, 3);
  assert.equal(o.maxPages, 500);
  assert.equal(o.concurrency, 4);
  assert.equal(o.respectRobots, true);
  assert.equal(o.format, 'table');
  assert.match(o.userAgent, /^broken-link-checker-cli\/1\.0 \(\+https:\/\/github\.com\/asimcreative\/broken-link-checker-cli\)$/);
});

test('the bin script runs as a process and sets the exit code', async () => {
  const run = (args) =>
    new Promise((resolve) => {
      execFile(process.execPath, [BIN, ...args], (error, stdout) => resolve({ code: error ? error.code : 0, stdout }));
    });
  const ok = await run([healthy.base, '-r', '0', '-f', 'csv']);
  assert.equal(ok.code, 0);
  assert.match(ok.stdout, /^type,status,url,final_url,error,found_on,tag,attr/);
  const bad = await run([broken.base, '-r', '0']);
  assert.equal(bad.code, 1);
});
