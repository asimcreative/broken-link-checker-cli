import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLimiter } from '../src/limiter.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('never runs more than the concurrency limit at once', async () => {
  const limit = createLimiter({ concurrency: 3 });
  let running = 0;
  let peak = 0;
  const results = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      limit(async () => {
        running++;
        peak = Math.max(peak, running);
        await sleep(10);
        running--;
        return i;
      }),
    ),
  );
  assert.equal(peak, 3);
  assert.deepEqual(results, [...Array(12).keys()]);
});

test('spaces task starts by the delay', async () => {
  const limit = createLimiter({ concurrency: 5, delay: 40 });
  const starts = [];
  await Promise.all([1, 2, 3].map(() => limit(async () => starts.push(Date.now()))));
  assert.ok(starts[1] - starts[0] >= 35, `gap ${starts[1] - starts[0]}`);
  assert.ok(starts[2] - starts[1] >= 35, `gap ${starts[2] - starts[1]}`);
});

test('propagates errors without blocking the queue', async () => {
  const limit = createLimiter({ concurrency: 1 });
  const failed = limit(async () => {
    throw new Error('boom');
  });
  const ok = limit(async () => 'next');
  await assert.rejects(failed, /boom/);
  assert.equal(await ok, 'next');
});
