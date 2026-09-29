/**
 * Load shedding for the scoring endpoints. A process past its capacity queues requests until
 * every one of them times out, clients included, so nothing gets answered (measured: one process
 * at twice its capacity answered 74% of requests, all after the SDKs' deadline). When the event
 * loop falls behind, refusing a share of requests at once with `503 overloaded` keeps the rest
 * inside the latency budget. The SDKs fail open on it and do not retry it.
 *
 * Lag is measured directly: a timer due every `tickMs` that fires late shows how long work sat
 * waiting. (`perf_hooks.monitorEventLoopDelay` under-reported a 120 ms block as ~20 ms, so it is
 * not used.) The share adapts once per window: up in steps while the worst lag in the window is
 * over target, down slowly once it recovers, so it settles near what the process can carry
 * instead of switching on and off.
 */
export interface Shedder {
  /** True for this request's share of the traffic that should be refused. */
  shouldShed(): boolean;
  /** The share currently refused, 0–0.95 (for metrics and tests). */
  readonly fraction: number;
  close(): void;
}

export const NEVER_SHED: Shedder = { shouldShed: () => false, fraction: 0, close: () => {} };

export function eventLoopShedder(opts: { targetLagMs: number; tickMs?: number; windowTicks?: number; random?: () => number }): Shedder {
  const tickMs = opts.tickMs ?? 25;
  const windowTicks = opts.windowTicks ?? 10;
  const random = opts.random ?? Math.random;
  let fraction = 0;
  let worstLag = 0;
  let ticks = 0;
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    worstLag = Math.max(worstLag, now - last - tickMs);
    last = now;
    if (++ticks < windowTicks) return;
    // Always let a little through, so recovery is seen.
    fraction = worstLag > opts.targetLagMs ? Math.min(0.95, fraction + 0.1) : Math.max(0, fraction - 0.05);
    worstLag = 0;
    ticks = 0;
  }, tickMs);
  timer.unref();
  return {
    shouldShed: () => fraction > 0 && random() < fraction,
    get fraction() {
      return fraction;
    },
    close: () => clearInterval(timer),
  };
}
