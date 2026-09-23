'use client';

import { useActionState, useMemo, useState } from 'react';
import { saveSettingsAction, type FormState } from '@/app/actions';
import { Button, Field, Input, Notice } from './ui';

interface Props {
  shadowMode: boolean;
  enforcement: boolean;
  verify: number;
  restrict: number;
  trialLength: number;
  perTrialCost: number;
  sdkAbsentNeutral: boolean;
  /** Signups per score, 0–100, over the last 30 days. */
  histogram: number[];
}

/**
 * Screen 4. The live preview is the key affordance: moving a threshold immediately shows how many
 * of the last 30 days' signups would have been allowed, verified or restricted.
 */
export function ScoringForm(p: Props) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveSettingsAction, {});
  const [verify, setVerify] = useState(p.verify);
  const [restrict, setRestrict] = useState(p.restrict);
  const invalid = verify > restrict;

  const preview = useMemo(() => {
    const sum = (from: number, to: number) => p.histogram.slice(from, to + 1).reduce((a, b) => a + b, 0);
    const total = sum(0, 100);
    return { total, allow: sum(0, verify - 1), verify: sum(verify, restrict - 1), restrict: sum(restrict, 100) };
  }, [p.histogram, verify, restrict]);
  const share = (n: number) => (preview.total ? `${Math.round((n / preview.total) * 1000) / 10}%` : '0%');

  return (
    <form action={action} className="grid max-w-3xl gap-10">
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.ok && state.message && <Notice tone="ok">{state.message}</Notice>}

      <fieldset className="grid gap-3">
        <legend className="mb-2 text-base font-semibold">Shadow mode</legend>
        <label className="flex gap-3">
          <input type="radio" name="shadow_mode" value="on" defaultChecked={p.shadowMode} className="mt-1 accent-ink" />
          <span>
            <span className="font-semibold">On</span>
            <span className="block text-sm text-ink-soft">Score and explain every signup, but always answer “allow”. Recommended while you get to know the scores.</span>
          </span>
        </label>
        <label className="flex gap-3">
          <input type="radio" name="shadow_mode" value="off" defaultChecked={!p.shadowMode} disabled={!p.enforcement} className="mt-1 accent-ink" />
          <span>
            <span className="font-semibold">Off</span>
            <span className="block text-sm text-ink-soft">
              {p.enforcement ? 'Answer verify or restrict according to the thresholds below.' : 'Enforcement needs the Starter plan or above.'}
            </span>
          </span>
        </label>
      </fieldset>

      <fieldset className="grid gap-4">
        <legend className="mb-2 text-base font-semibold">Thresholds</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Verify from score" htmlFor="verify">
            <div className="flex items-center gap-3">
              <input
                id="verify-range"
                type="range"
                min={1}
                max={100}
                value={verify}
                onChange={(e) => setVerify(Number(e.target.value))}
                className="flex-1 accent-verify"
                aria-label="Verify threshold"
              />
              <Input id="verify" name="verify" type="number" min={1} max={100} value={verify} onChange={(e) => setVerify(Number(e.target.value))} className="w-20" />
            </div>
          </Field>
          <Field label="Restrict from score" htmlFor="restrict">
            <div className="flex items-center gap-3">
              <input
                id="restrict-range"
                type="range"
                min={1}
                max={100}
                value={restrict}
                onChange={(e) => setRestrict(Number(e.target.value))}
                className="flex-1 accent-restrict"
                aria-label="Restrict threshold"
              />
              <Input id="restrict" name="restrict" type="number" min={1} max={100} value={restrict} onChange={(e) => setRestrict(Number(e.target.value))} className="w-20" />
            </div>
          </Field>
        </div>
        {invalid ? (
          <p className="text-sm text-restrict">The verify threshold has to be at or below the restrict threshold.</p>
        ) : (
          <div aria-live="polite">
            <div className="flex h-2.5 overflow-hidden rounded-full bg-rule" aria-hidden>
              <span className="bg-allow" style={{ width: share(preview.allow) }} />
              <span className="bg-verify" style={{ width: share(preview.verify) }} />
              <span className="bg-restrict" style={{ width: share(preview.restrict) }} />
            </div>
            <p className="mt-2 text-sm">
              With these thresholds, the last 30 days would have been{' '}
              <strong className="text-allow">{preview.allow} allow</strong> ({share(preview.allow)}),{' '}
              <strong className="text-verify">{preview.verify} verify</strong> ({share(preview.verify)}) and{' '}
              <strong className="text-restrict">{preview.restrict} restrict</strong> ({share(preview.restrict)}).
            </p>
          </div>
        )}
      </fieldset>

      <div className="grid gap-6 sm:grid-cols-2">
        <Field label="Trial length" htmlFor="trial" hint="After this many days without feedback, a trial counts as expired.">
          <div className="flex items-center gap-2">
            <Input id="trial" name="default_trial_length_days" type="number" min={1} max={365} defaultValue={p.trialLength} className="w-24" />
            <span className="text-sm text-ink-soft">days</span>
          </div>
        </Field>
        <Field label="Cost of one trial" htmlFor="cost" hint="Used only for the “trial cost avoided” estimate on the overview.">
          <div className="flex items-center gap-2">
            <span className="text-sm text-ink-soft">$</span>
            <Input id="cost" name="per_trial_cost" type="number" min={0} step="0.01" defaultValue={p.perTrialCost} className="w-28" />
          </div>
        </Field>
      </div>

      <fieldset className="grid gap-2">
        <legend className="mb-2 text-base font-semibold">Advanced</legend>
        <input type="hidden" name="sdk_absent_neutral_present" value="1" />
        <label className="flex gap-3">
          <input type="checkbox" name="sdk_absent_neutral" defaultChecked={p.sdkAbsentNeutral} className="mt-1 accent-ink" />
          <span>
            <span className="font-semibold">Treat a missing browser script as neutral</span>
            <span className="block text-sm text-ink-soft">
              Scores it 0 instead of +10. Turn on if you run server-only, or only load the script after cookie consent.
            </span>
          </span>
        </label>
      </fieldset>

      <div>
        <Button variant="primary" type="submit" disabled={pending || invalid}>
          {pending ? 'Saving…' : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}
