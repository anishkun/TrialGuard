'use client';

import { Button } from '@/components/ui';

export default function Error({ reset, error }: { reset: () => void; error: Error & { digest?: string } }) {
  return (
    <div className="grid max-w-md gap-4 py-12">
      <h1>This page could not load</h1>
      <p className="text-ink-soft">
        Something failed on our side. Nothing was changed. Try again; if it keeps happening, send us this reference:{' '}
        <code className="font-mono">{error.digest ?? 'none'}</code>
      </p>
      <div>
        <Button onClick={reset}>Try again</Button>
      </div>
    </div>
  );
}
