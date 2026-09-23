import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';

/** Small, quiet primitives. The only loud thing in this UI is the evidence track. */

const base =
  'inline-flex items-center justify-center gap-1.5 rounded-md px-3.5 h-9 text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap';
const variants = {
  primary: 'bg-ink text-surface hover:bg-ink-soft',
  quiet: 'border border-rule-strong bg-surface text-ink hover:bg-paper',
  danger: 'border border-restrict/40 bg-surface text-restrict hover:bg-restrict-wash',
  ghost: 'text-ink-soft hover:text-ink hover:bg-paper',
};

type Variant = keyof typeof variants;

export function Button({ variant = 'quiet', className = '', ...props }: ComponentProps<'button'> & { variant?: Variant }) {
  return <button className={`${base} ${variants[variant]} ${className}`} {...props} />;
}

export function LinkButton({ variant = 'quiet', className = '', ...props }: ComponentProps<typeof Link> & { variant?: Variant }) {
  return <Link className={`${base} ${variants[variant]} ${className}`} {...props} />;
}

export function Input({ className = '', ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={`h-9 rounded-md border border-rule-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-faint focus-visible:border-cat-linkage ${className}`}
      {...props}
    />
  );
}

export function Select({ className = '', ...props }: ComponentProps<'select'>) {
  return <select className={`h-9 rounded-md border border-rule-strong bg-surface px-2.5 text-sm text-ink ${className}`} {...props} />;
}

export function Field({ label, hint, children, htmlFor }: { label: string; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-semibold text-ink">
        {label}
      </label>
      {children}
      {hint && <p className="text-sm text-ink-soft">{hint}</p>}
    </div>
  );
}

/** A titled region separated by a rule — sections are not boxed into cards. */
export function Section({ title, aside, children, className = '' }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`border-t border-rule pt-5 ${className}`}>
      {(title || aside) && (
        <div className="mb-4 flex items-baseline justify-between gap-4">
          {title && <h2>{title}</h2>}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

export function Code({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <code className={`font-mono text-[0.9em] text-ink ${className}`}>{children}</code>;
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'error' | 'ok'; children: ReactNode }) {
  const tones = {
    info: 'border-cat-linkage/30 bg-surface',
    warn: 'border-verify/40 bg-verify-wash',
    error: 'border-restrict/40 bg-restrict-wash text-restrict',
    ok: 'border-allow/40 bg-allow-wash',
  };
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-md border px-4 py-3 text-sm ${tones[tone]}`}>
      {children}
    </div>
  );
}
