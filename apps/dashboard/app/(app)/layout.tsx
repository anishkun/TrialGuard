import { setModeAction, signOutAction } from '@/app/actions';
import { Nav } from '@/components/nav';
import { requireContext } from '@/lib/context';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireContext();
  return (
    <div className="min-h-dvh">
      {ctx.mode === 'test' && (
        <div className="bg-test text-test-ink">
          <div className="mx-auto flex max-w-[1120px] items-center justify-between gap-4 px-4 py-1.5 text-sm sm:px-6">
            <span>You are looking at test data. Test signups never mix with live ones.</span>
            <form action={setModeAction}>
              <input type="hidden" name="mode" value="live" />
              <button className="font-semibold underline underline-offset-2">Switch to live</button>
            </form>
          </div>
        </div>
      )}
      <header className="border-b border-rule bg-surface">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
          <span className="text-base font-bold tracking-tight">TrialGuard</span>
          <Nav docsUrl={process.env.TG_DOCS_URL ?? 'https://docs.trialguard.dev'} />
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="font-semibold">{ctx.org.name}</span>
            <form action={setModeAction} className="flex rounded-md border border-rule-strong p-0.5" aria-label="Data">
              {(['live', 'test'] as const).map((m) => (
                <button
                  key={m}
                  name="mode"
                  value={m}
                  aria-pressed={ctx.mode === m}
                  className="rounded px-2 py-0.5 text-xs font-semibold text-ink-soft aria-pressed:bg-ink aria-pressed:text-surface"
                >
                  {m === 'live' ? 'Live' : 'Test'}
                </button>
              ))}
            </form>
            <form action={signOutAction}>
              <button className="text-ink-soft hover:text-ink">Sign out</button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-[1120px] px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}
