/**
 * Load shedding for the scoring endpoints. A process past its capacity queues requests until
 * every one of them times out, clients included, so nothing gets answered (measured on a CI
 * runner: at twice its capacity one process answered at best 74% of requests, all after the SDKs'
 * deadline). Refusing the excess at once with `503 overloaded` keeps the rest inside the latency
 * budget. The SDKs fail open on it and do not retry it.
 *
 * Two signals, because the queue can form in two places:
 * - **In flight.** Requests waiting on the database pool (or anything downstream) leave the event
 *   loop idle, so only a cap on concurrent scoring requests sees them. This is the one that fired
 *   in the load test.
 * - **Event-loop lag,** for CPU saturation. A timer due every `tickMs` that fires late shows how
 *   long work sat waiting. (`perf_hooks.monitorEventLoopDelay` reported a 120 ms block as ~20 ms,
 *   so it is not used.) The share refused adapts once per window: up in steps while the worst lag
 *   is over target, down slowly after, so it settles near capacity instead of flapping.
 */
export interface Shedder {
  /**
   * Admit or refuse one request. Admitted requests must call the returned `done` when they finish
   * (answered or abandoned); `null` means refuse.
   */
  admit(): (() => void) | null;
  /** The share currently refused for lag, 0–0.95 (for metrics and tests). */
  readonly lagFraction: number;
  readonly inflight: number;
  close(): void;
}

export const NEVER_SHED: Shedder = { admit: () => () => {}, lagFraction: 0, inflight: 0, close: () => {} };

export function shedder(opts: {
  /** Refuse above this many scoring requests in flight. */
  maxInflight: number;
  /** Refuse a growing share while the event loop is this far behind. 0: no lag signal. */
  targetLagMs: number;
  tickMs?: number;
  windowTicks?: number;
  random?: () => number;
}): Shedder {
  const tickMs = opts.tickMs ?? 25;
  const windowTicks = opts.windowTicks ?? 10;
  const random = opts.random ?? Math.random;
  let lagFraction = 0;
  let inflight = 0;
  let worstLag = 0;
  let ticks = 0;
  let last = performance.now();
  const timer =
    opts.targetLagMs > 0
      ? setInterval(() => {
          const now = performance.now();
          worstLag = Math.max(worstLag, now - last - tickMs);
          last = now;
          if (++ticks < windowTicks) return;
          // Always let a little through, so recovery is seen.
          lagFraction = worstLag > opts.targetLagMs ? Math.min(0.95, lagFraction + 0.1) : Math.max(0, lagFraction - 0.05);
          worstLag = 0;
          ticks = 0;
        }, tickMs)
      : null;
  timer?.unref();
  return {
    admit() {
      if (inflight >= opts.maxInflight) return null;
      if (lagFraction > 0 && random() < lagFraction) return null;
      inflight++;
      let finished = false;
      return () => {
        if (finished) return;
        finished = true;
        inflight--;
      };
    },
    get lagFraction() {
      return lagFraction;
    },
    get inflight() {
      return inflight;
    },
    close: () => {
      if (timer) clearInterval(timer);
    },
  };
}
