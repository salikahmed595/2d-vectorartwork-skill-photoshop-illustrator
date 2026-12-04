import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Limiter, KeyedSerial, Scheduler } from '../../src/pool.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('Limiter never runs more than max at once, and runs everything', async () => {
  const lim = new Limiter(3);
  let active = 0;
  let peak = 0;
  const out = await Promise.all(Array.from({ length: 10 }, (_, i) => lim.run(async () => {
    active++; peak = Math.max(peak, active);
    await sleep(5);
    active--;
    return i;
  })));
  assert.equal(peak, 3);
  assert.deepEqual(out, [...Array(10).keys()]);
});

test('Limiter releases its slot when a task throws', async () => {
  const lim = new Limiter(1);
  await assert.rejects(lim.run(async () => { throw new Error('boom'); }), /boom/);
  assert.equal(await lim.run(async () => 'next'), 'next');
});

test('Limiter rejects a bad size', () => {
  assert.throws(() => new Limiter(0), RangeError);
  assert.throws(() => new Limiter(1.5), RangeError);
});

test('KeyedSerial runs one key in order and different keys at the same time', async () => {
  const ks = new KeyedSerial();
  const log = [];
  const t0 = Date.now();
  await Promise.all([
    ks.run('a', async () => { await sleep(30); log.push('a1'); }),
    ks.run('a', async () => { log.push('a2'); }),
    ks.run('b', async () => { await sleep(30); log.push('b1'); }),
  ]);
  const ms = Date.now() - t0;
  assert.ok(log.indexOf('a1') < log.indexOf('a2'), 'a keeps its order');
  assert.ok(ms < 55, `a and b overlapped (${ms} ms)`);
});

test('KeyedSerial keeps going after a failure on the same key', async () => {
  const ks = new KeyedSerial();
  await assert.rejects(ks.run('a', async () => { throw new Error('x'); }));
  assert.equal(await ks.run('a', async () => 2), 2);
  assert.equal(ks.size, 0, 'idle keys are forgotten');
});

test('Scheduler: per-asset order plus a global cap, with stats', async () => {
  const s = new Scheduler({ concurrency: 2 });
  let active = 0; let peak = 0;
  const job = (k) => s.run(k, async () => { active++; peak = Math.max(peak, active); await sleep(10); active--; return k; });
  const r = await Promise.all(['a', 'b', 'c', 'a', 'b', 'c'].map(job));
  assert.deepEqual(r, ['a', 'b', 'c', 'a', 'b', 'c']);
  assert.equal(peak, 2);
  const st = s.stats();
  assert.equal(st.completed, 6);
  assert.equal(st.failed, 0);
  assert.equal(st.concurrency, 2);
});
