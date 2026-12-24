import type { Window } from 'happy-dom';

/** Deterministic window timers for happy-dom UI tests: nothing fires until `tick` or `tickRaf`. */
export class FakeTimers {
  time = 0;
  private seq = 0;
  private readonly timers = new Map<number, { at: number; every: number | null; fn: () => void }>();
  private readonly rafs = new Map<number, (time: number) => void>();

  setTimeout = (fn: () => void, ms = 0): number => {
    const id = ++this.seq;
    this.timers.set(id, { at: this.time + Math.max(0, ms), every: null, fn });
    return id;
  };

  clearTimeout = (id: number | undefined): void => {
    if (id !== undefined) this.timers.delete(id);
  };

  setInterval = (fn: () => void, ms = 0): number => {
    const id = ++this.seq;
    const every = Math.max(1, ms);
    this.timers.set(id, { at: this.time + every, every, fn });
    return id;
  };

  clearInterval = (id: number | undefined): void => {
    if (id !== undefined) this.timers.delete(id);
  };

  requestAnimationFrame = (cb: (time: number) => void): number => {
    const id = ++this.seq;
    this.rafs.set(id, cb);
    return id;
  };

  cancelAnimationFrame = (id: number): void => {
    this.rafs.delete(id);
  };

  get pending(): number {
    return this.timers.size;
  }

  tick(ms: number): void {
    const target = this.time + ms;
    while (true) {
      let nextId: number | null = null;
      let nextAt = target + 1;
      for (const [id, t] of this.timers) {
        if (t.at <= target && t.at < nextAt) {
          nextAt = t.at;
          nextId = id;
        }
      }
      if (nextId === null) break;
      const entry = this.timers.get(nextId)!;
      this.time = entry.at;
      if (entry.every !== null) entry.at = this.time + entry.every;
      else this.timers.delete(nextId);
      entry.fn();
    }
    this.time = target;
  }

  tickRaf(ms = 16): void {
    this.time += ms;
    for (const [id, cb] of [...this.rafs]) if (this.rafs.delete(id)) cb(this.time);
  }

  clear(): void {
    this.timers.clear();
    this.rafs.clear();
  }
}

/** Replaces a happy-dom Window's timer APIs with deterministic fake timers so tests never arm real OS timers. */
export function stubWindowTimers(win: Window, timers = new FakeTimers()): FakeTimers {
  Object.assign(win, {
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
    requestAnimationFrame: timers.requestAnimationFrame,
    cancelAnimationFrame: timers.cancelAnimationFrame,
  });
  return timers;
}
