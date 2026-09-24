import { SubNav } from '@/components/nav';

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid gap-6">
      <h1>Settings</h1>
      <SubNav
        items={[
          { href: '/settings', label: 'Scoring' },
          { href: '/settings/keys', label: 'API keys' },
          { href: '/settings/data', label: 'Allow-lists and data' },
          { href: '/settings/security', label: 'Security events' },
          { href: '/settings/billing', label: 'Plan and billing' },
        ]}
      />
      {children}
    </div>
  );
}
