/** Presentation helpers shared by pages. Plain language, sentence case. */

export const CATEGORY_LABEL: Record<string, string> = {
  LINKAGE: 'Seen before',
  VELOCITY: 'Many signups at once',
  BEHAVIOUR: 'Behaviour',
  DEVICE: 'Device',
  NETWORK: 'Network',
  EMAIL: 'Email',
  MITIGATING: 'Lowers risk',
  ALLOWLIST: 'Allow-list',
};

export const CATEGORY_COLOR: Record<string, string> = {
  LINKAGE: 'var(--color-cat-linkage)',
  VELOCITY: 'var(--color-cat-velocity)',
  BEHAVIOUR: 'var(--color-cat-behaviour)',
  DEVICE: 'var(--color-cat-device)',
  NETWORK: 'var(--color-cat-network)',
  EMAIL: 'var(--color-cat-email)',
  MITIGATING: 'var(--color-cat-mitigating)',
};

/** Order evidence is drawn in: the strongest kind of evidence (repetition) first. */
export const CATEGORY_ORDER = ['LINKAGE', 'VELOCITY', 'BEHAVIOUR', 'DEVICE', 'NETWORK', 'EMAIL'];

export const ACTION_LABEL = { allow: 'Allow', verify: 'Verify', restrict: 'Restrict' } as const;

export const STATUS_LABEL: Record<string, string> = {
  trial_active: 'Trial active',
  trial_expired: 'Trial expired',
  converted_to_paid: 'Paying customer',
  confirmed_abuse: 'Marked abuse',
  confirmed_legit: 'Marked legit',
};

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

export function timeAgo(date: Date, now = new Date()): string {
  const s = Math.round((date.getTime() - now.getTime()) / 1000);
  const abs = Math.abs(s);
  if (abs < 60) return 'just now';
  if (abs < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  if (abs < 30 * 86400) return rtf.format(Math.round(s / 86400), 'day');
  return formatDate(date);
}

export function formatDate(date: Date): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

export function formatDateTime(date: Date): string {
  return `${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(date)} UTC`;
}

export const num = (n: number) => new Intl.NumberFormat('en').format(n);
export const pct = (n: number, d: number) => (d === 0 ? '0%' : `${((n / d) * 100).toFixed(n / d < 0.1 && n > 0 ? 1 : 0)}%`);
