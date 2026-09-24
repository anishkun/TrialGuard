import type { NextConfig } from 'next';

const config: NextConfig = {
  // Workspace packages export TypeScript source.
  transpilePackages: ['@trialguard/core', '@trialguard/crypto', '@trialguard/db', '@trialguard/engine', '@trialguard/linkage', '@trialguard/enrichment', '@trialguard/telemetry'],
  // Native / WASM / connection-pooling libraries stay as Node requires on the server.
  serverExternalPackages: ['@electric-sql/pglite', 'postgres', 'ioredis', 'bullmq', 'maxmind', '@aws-sdk/client-kms', '@aws-sdk/client-s3', '@sentry/node', '@opentelemetry/sdk-node'],
  poweredByHeader: false,
  output: 'standalone',
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default config;
