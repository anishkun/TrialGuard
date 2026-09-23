'use client';

import { useState } from 'react';
import { deleteSignupAction } from '@/app/actions';
import { Button } from './ui';

/** Deleting is irreversible, so it takes a second, explicit step (docs/10 Screen 3 note). */
export function DeleteSignup({ id }: { id: string }) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <Button variant="danger" type="button" onClick={() => setConfirming(true)}>
        Delete data
      </Button>
    );
  }
  return (
    <form action={deleteSignupAction} className="flex flex-wrap items-center gap-2 rounded-md border border-restrict/40 bg-restrict-wash px-3 py-2">
      <input type="hidden" name="id" value={id} />
      <span className="text-sm">Delete this signup and every signal stored for it? This cannot be undone.</span>
      <Button variant="danger" type="submit">
        Delete permanently
      </Button>
      <Button variant="ghost" type="button" onClick={() => setConfirming(false)}>
        Keep it
      </Button>
    </form>
  );
}
