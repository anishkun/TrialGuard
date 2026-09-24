'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Re-render the server component tree every `everyMs` while the tab is visible (onboarding polling). */
export function AutoRefresh({ everyMs }: { everyMs: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, everyMs);
    return () => clearInterval(t);
  }, [router, everyMs]);
  return null;
}
