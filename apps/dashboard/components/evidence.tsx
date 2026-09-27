import { ACTION_LABEL, CATEGORY_COLOR, CATEGORY_LABEL, CATEGORY_ORDER } from '@/lib/format';
import type { Action } from '@/lib/queries';

/**
 * The evidence track — the one bold element of the dashboard. A score is drawn as the evidence
 * that built it: one segment per rule category, left to right, on a 0–100 track with the tenant's
 * thresholds marked. Mitigating evidence is hatched and subtracted from the end. Caps and the
 * linkage gate are shown, not hidden, so the arithmetic in the reasons list is visible here too.
 */
export function EvidenceTrack({
  score,
  categories,
  gateApplied,
  thresholds,
}: {
  score: number;
  categories: Record<string, number>;
  gateApplied: boolean;
  thresholds: { verify: number; restrict: number };
}) {
  const positive = CATEGORY_ORDER.filter((c) => (categories[c] ?? 0) > 0).map((c) => ({ c, v: categories[c]! }));
  const totalPositive = positive.reduce((a, s) => a + s.v, 0);
  const mitigating = Math.min(0, categories.MITIGATING ?? 0);
  const clampAt = Math.min(totalPositive, 100);

  let x = 0;
  const segments = positive.map(({ c, v }) => {
    const start = Math.min(x, 100);
    const end = Math.min(x + v, 100);
    x += v;
    return { c, v, start, width: end - start };
  });

  return (
    <figure className="grid gap-2" aria-label={`Score ${score} out of 100`}>
      <div className="relative h-11 pt-4">
        {/* Threshold ticks */}
        {(['verify', 'restrict'] as const).map((t) => (
          <div key={t} className="absolute top-0 bottom-0 flex flex-col items-center" style={{ left: `${thresholds[t]}%` }}>
            <span className={`-translate-x-1/2 text-[11px] leading-none font-semibold ${t === 'verify' ? 'text-verify' : 'text-restrict'}`}>
              {ACTION_LABEL[t]} {thresholds[t]}
            </span>
            <span className={`mt-0.5 w-px flex-1 ${t === 'verify' ? 'bg-verify' : 'bg-restrict'}`} />
          </div>
        ))}
        {/* Track */}
        <div className="relative h-6 overflow-hidden rounded-[3px] bg-rule/60">
          {segments.map((s) =>
            s.width > 0 ? (
              <div
                key={s.c}
                title={`${CATEGORY_LABEL[s.c]}: +${s.v}`}
                className="absolute inset-y-0 border-r border-surface/70"
                style={{ left: `${s.start}%`, width: `${s.width}%`, background: CATEGORY_COLOR[s.c] }}
              />
            ) : null,
          )}
          {mitigating < 0 && clampAt > 0 && (
            <div
              title={`${CATEGORY_LABEL.MITIGATING}: ${mitigating}`}
              className="hatch-mitigating absolute inset-y-0 bg-surface"
              style={{ left: `${Math.max(0, clampAt + mitigating)}%`, width: `${Math.min(-mitigating, clampAt)}%` }}
            />
          )}
        </div>
        {/* Final score marker */}
        <div className="absolute bottom-[-6px] top-3 w-0.5 bg-ink" style={{ left: `calc(${score}% - 1px)` }} aria-hidden />
      </div>
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-soft">
        {positive.map(({ c, v }) => (
          <span key={c} className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-[2px]" style={{ background: CATEGORY_COLOR[c] }} />
            {CATEGORY_LABEL[c]} <span className="text-ink font-semibold">+{v}</span>
          </span>
        ))}
        {mitigating < 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="hatch-mitigating size-2.5 rounded-[2px]" />
            {CATEGORY_LABEL.MITIGATING} <span className="text-ink font-semibold">{mitigating}</span>
          </span>
        )}
        {totalPositive > 100 && <span>Evidence adds up to {totalPositive}; scores stop at 100.</span>}
        {gateApplied && <span>Capped at 65: nothing shows this person has been here before.</span>}
      </figcaption>
    </figure>
  );
}

/** Quiet score bar for table rows: filled to the score in the colour of the recommended action. */
export function ScoreBar({ score, action }: { score: number; action: Action }) {
  const color = { allow: 'var(--color-allow)', verify: 'var(--color-verify)', restrict: 'var(--color-restrict)' }[action];
  return (
    <span className="inline-flex items-center gap-2.5">
      <span className="w-8 text-right font-semibold tabular-nums">{score}</span>
      <span className="relative h-1.5 w-16 overflow-hidden rounded-full bg-rule" aria-hidden>
        <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.max(score, 2)}%`, background: color }} />
      </span>
    </span>
  );
}

/**
 * Action label. In shadow mode the recommendation was not enforced: drawn hollow, with the
 * reason in the accessible name and tooltip (docs/10 Screen 2 note).
 */
export function ActionBadge({ action, shadow = false }: { action: Action; shadow?: boolean }) {
  const solid = { allow: 'bg-allow text-surface', verify: 'bg-verify text-surface', restrict: 'bg-restrict text-surface' }[action];
  const hollow = { allow: 'border-allow text-allow', verify: 'border-verify text-verify', restrict: 'border-restrict text-restrict' }[action];
  const label = ACTION_LABEL[action];
  return (
    <span
      title={shadow ? 'Shadow mode: recommended, not enforced' : undefined}
      aria-label={shadow ? `${label} (recommended, shadow mode)` : label}
      className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold ${shadow ? `border border-dashed ${hollow}` : solid}`}
    >
      {label}
    </span>
  );
}
