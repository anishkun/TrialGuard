import { ScoringForm } from '@/components/scoring-form';
import { requireContext } from '@/lib/context';
import { getScoreHistogram } from '@/lib/queries';
import { getDb } from '@/lib/server';

export const metadata = { title: 'Scoring settings' };

export default async function ScoringSettings() {
  const ctx = await requireContext();
  const s = ctx.tenant.settings;
  const histogram = await getScoreHistogram(getDb(), ctx.tenant, 30);
  return (
    <ScoringForm
      key={ctx.tenant.id}
      shadowMode={s.shadow_mode}
      enforcement={ctx.tenant.enforcement}
      verify={s.thresholds.verify}
      restrict={s.thresholds.restrict}
      trialLength={s.default_trial_length_days}
      perTrialCost={s.per_trial_cost}
      sdkAbsentNeutral={s.sdk_absent_neutral}
      histogram={histogram}
    />
  );
}
