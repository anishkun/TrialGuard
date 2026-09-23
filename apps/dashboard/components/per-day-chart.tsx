'use client';

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

const SERIES = [
  { key: 'allow', label: 'Allow', color: 'var(--color-allow)' },
  { key: 'verify', label: 'Verify', color: 'var(--color-verify)' },
  { key: 'restrict', label: 'Restrict', color: 'var(--color-restrict)' },
] as const;

const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function PerDayChart({ data }: { data: { day: string; allow: number; verify: number; restrict: number }[] }) {
  return (
    <div>
      <div className="h-56" role="img" aria-label="Signups per day by recommended action">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 0, bottom: 0, left: -18 }} barCategoryGap={data.length > 40 ? 1 : 3}>
            <CartesianGrid vertical={false} stroke="var(--color-rule)" />
            <XAxis dataKey="day" tickFormatter={short} tickLine={false} axisLine={false} minTickGap={24} tick={{ fill: 'var(--color-ink-faint)', fontSize: 12 }} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: 'var(--color-ink-faint)', fontSize: 12 }} />
            <Tooltip
              cursor={{ fill: 'var(--color-rule)', opacity: 0.4 }}
              labelFormatter={(d) => short(String(d))}
              contentStyle={{ borderRadius: 6, border: '1px solid var(--color-rule-strong)', fontSize: 13 }}
            />
            {SERIES.map((s) => (
              <Bar key={s.key} dataKey={s.key} name={s.label} stackId="a" fill={s.color} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 flex gap-4 text-sm text-ink-soft">
        {SERIES.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-[2px]" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
        <span className="ml-auto">Days in UTC</span>
      </p>
    </div>
  );
}
