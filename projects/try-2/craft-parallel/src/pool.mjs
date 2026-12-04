/**
 * Concurrency primitives for parallel agents.
 *   Limiter     — at most N tasks at once across the whole server (CPU cap).
 *   KeyedSerial — tasks with the same key (one asset = one engine session) run one at a time, in order;
 *                 different keys run side by side. An engine session is not safe for two callers at once.
 *   Scheduler   — both: per-asset order inside a global cap, with counters for pool_stats.
 */
export class Limiter {
  #max; #active = 0; #queue = [];
  constructor(max) {
    if (!Number.isInteger(max) || max < 1) throw new RangeError(`concurrency must be a whole number >= 1 (got ${max})`);
    this.#max = max;
  }
  get max() { return this.#max; }
  get active() { return this.#active; }
  get queued() { return this.#queue.length; }
  run(fn) {
    return new Promise((resolve, reject) => {
      const start = () => {
        this.#active++;
        Promise.resolve().then(fn).then(resolve, reject).finally(() => {
          this.#active--;
          const next = this.#queue.shift();
          if (next) next();
        });
      };
      if (this.#active < this.#max) start(); else this.#queue.push(start);
    });
  }
}

export class KeyedSerial {
  #tails = new Map();
  get size() { return this.#tails.size; }
  /** True while the key has a call running or queued. */
  has(key) { return this.#tails.has(key); }
  run(key, fn) {
    const prev = this.#tails.get(key) ?? Promise.resolve();
    const result = prev.then(() => fn());
    const done = result.then(() => {}, () => {});
    this.#tails.set(key, done);
    // finally runs before the caller resumes, so an idle key is gone by then.
    return result.finally(() => { if (this.#tails.get(key) === done) this.#tails.delete(key); });
  }
}

export class Scheduler {
  #limiter; #serial = new KeyedSerial();
  #completed = 0; #failed = 0; #peak = 0; #busyMs = 0;
  constructor({ concurrency }) { this.#limiter = new Limiter(concurrency); }
  run(key, fn) {
    return this.#serial.run(key, () => this.#limiter.run(async () => {
      this.#peak = Math.max(this.#peak, this.#limiter.active);
      const t0 = performance.now();
      try {
        const r = await fn();
        this.#completed++;
        return r;
      } catch (e) {
        this.#failed++;
        throw e;
      } finally {
        this.#busyMs += performance.now() - t0;
      }
    }));
  }
  /** No call running or queued for this key. */
  isIdle(key) { return !this.#serial.has(key); }
  /** Keep the key's order but skip the global cap (for quick housekeeping on an idle key, such as eviction). */
  runSerial(key, fn) { return this.#serial.run(key, fn); }
  stats() {
    return {
      concurrency: this.#limiter.max, active: this.#limiter.active, queued: this.#limiter.queued,
      peak: this.#peak, completed: this.#completed, failed: this.#failed, busyMs: Math.round(this.#busyMs),
    };
  }
}
