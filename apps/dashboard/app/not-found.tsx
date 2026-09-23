import { LinkButton } from '@/components/ui';

export default function NotFound() {
  return (
    <main className="mx-auto grid max-w-md gap-4 px-4 py-24">
      <h1>Nothing here</h1>
      <p className="text-ink-soft">This page or signup does not exist, or it belongs to the other data set (live or test).</p>
      <div>
        <LinkButton href="/signups">Go to signups</LinkButton>
      </div>
    </main>
  );
}
