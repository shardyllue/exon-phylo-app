import type { RateLimitScheduler } from '../../types/index.js';

const realScheduler: RateLimitScheduler = {
  sleep: (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds)),
};

/** Smooth spacing limiter; concurrent callers reserve distinct request slots. */
export class RequestRateLimiter {
  private nextAvailableAt = 0;
  private pausedUntil = 0;
  private pending: Promise<void> = Promise.resolve();
  private readonly intervalMs: number;
  private readonly scheduler: RateLimitScheduler;
  private readonly now: () => number;

  constructor(
    requestsPerSecond = 3,
    options: { scheduler?: RateLimitScheduler; now?: () => number } = {},
  ) {
    if (!Number.isFinite(requestsPerSecond) || requestsPerSecond <= 0) {
      throw new RangeError(
        'requestsPerSecond must be a positive finite number',
      );
    }
    this.intervalMs = 1_000 / requestsPerSecond;
    this.scheduler = options.scheduler ?? realScheduler;
    this.now = options.now ?? Date.now;
  }

  acquire(): Promise<void> {
    const acquisition = this.pending.then(async () => {
      const now = this.now();
      let slot = Math.max(now, this.nextAvailableAt, this.pausedUntil);
      const delay = slot - now;
      if (delay > 0) await this.scheduler.sleep(delay);
      // Another request may have received a 429 while this slot was waiting.
      while (this.pausedUntil > slot) {
        const pausedUntil = this.pausedUntil;
        await this.scheduler.sleep(Math.max(0, pausedUntil - this.now()));
        slot = pausedUntil;
      }
      // Advance from actual wake-up time. If a timer or event loop wakes late,
      // the next request waits a full interval instead of joining a burst.
      this.nextAvailableAt = Math.max(slot, this.now()) + this.intervalMs;
    });
    this.pending = acquisition.catch(() => undefined);
    return acquisition;
  }

  pauseUntil(timestamp: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, timestamp);
  }
}

/** Shared default limiter for all NCBI requests, including the legacy check. */
export const defaultNcbiRateLimiter = new RequestRateLimiter(3);
