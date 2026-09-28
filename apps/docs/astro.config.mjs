import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://docs.trialguard.dev',
  integrations: [
    starlight({
      title: 'TrialGuard',
      description: 'Score new signups for repeat free-trial abuse, with the reasons.',
      customCss: ['./src/styles/theme.css'],
      lastUpdated: false,
      pagination: true,
      sidebar: [
        { label: 'Start', items: ['quickstart', 'concepts/how-scoring-works', 'concepts/reason-codes'] },
        { label: 'Guides', items: ['guides/test-mode', 'guides/device-cookie', 'guides/shadow-mode', 'guides/privacy'] },
        { label: 'SDKs', items: ['sdks/browser', 'sdks/node', 'sdks/python'] },
        { label: 'API reference', link: '/reference/' },
      ],
    }),
  ],
});
