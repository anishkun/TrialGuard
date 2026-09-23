import { PLAN_FEATURES } from '@trialguard/core';
import { AllowlistForm, DeleteUserDataForm } from '@/components/data-forms';
import { Section } from '@/components/ui';
import { requireContext } from '@/lib/context';

export const metadata = { title: 'Allow-lists and data' };

export default async function DataSettings() {
  const ctx = await requireContext();
  const s = ctx.tenant.settings;
  const features = PLAN_FEATURES[ctx.tenant.plan];
  return (
    <div className="grid max-w-3xl gap-10">
      <Section title="Allow-lists and retention">
        <AllowlistForm
          key={ctx.tenant.id}
          domains={s.allowlist_email_domains}
          ranges={s.allowlist_ip_ranges}
          retention={s.retention_days}
          maxRetention={features.maxRetentionDays}
          allowed={features.allowlists}
        />
      </Section>
      <Section title="Delete a person's data">
        <DeleteUserDataForm />
      </Section>
      <Section title="Where your data lives">
        <p className="max-w-prose text-sm text-ink-soft">
          Stored in the EU (Frankfurt), encrypted at rest with keys held in AWS KMS. Identifiers are hashed with a key unique to your
          account, so your data can never be matched against another customer’s.
        </p>
      </Section>
    </div>
  );
}
