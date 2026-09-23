'use client';

import { useState } from 'react';

/** Copies a value; the label confirms what happened. */
export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="h-7 rounded border border-rule-strong bg-surface px-2 text-xs font-semibold text-ink hover:bg-paper"
    >
      {copied ? 'Copied' : label}
    </button>
  );
}

export function KeyValue({ value }: { value: string }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <code className="truncate font-mono text-sm" data-testid="key-value">{value}</code>
      <CopyButton value={value} />
    </span>
  );
}
