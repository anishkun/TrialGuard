'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const ITEMS = [
  { href: '/', label: 'Overview', match: (p: string) => p === '/' },
  { href: '/signups', label: 'Signups', match: (p: string) => p.startsWith('/signups') },
  { href: '/settings', label: 'Settings', match: (p: string) => p.startsWith('/settings') },
];

export function Nav({ docsUrl }: { docsUrl: string }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="flex items-center gap-1">
      {ITEMS.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          aria-current={i.match(path) ? 'page' : undefined}
          className="rounded-md px-3 py-1.5 text-sm font-semibold text-ink-soft hover:text-ink aria-[current=page]:bg-ink aria-[current=page]:text-surface"
        >
          {i.label}
        </Link>
      ))}
      <a href={docsUrl} className="rounded-md px-3 py-1.5 text-sm font-semibold text-ink-soft hover:text-ink">
        Docs
      </a>
    </nav>
  );
}

export function SubNav({ items }: { items: { href: string; label: string }[] }) {
  const path = usePathname();
  return (
    <nav aria-label="Settings" className="flex gap-5 border-b border-rule">
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          aria-current={path === i.href ? 'page' : undefined}
          className="-mb-px border-b-2 border-transparent pb-2.5 text-sm font-semibold text-ink-soft hover:text-ink aria-[current=page]:border-ink aria-[current=page]:text-ink"
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
