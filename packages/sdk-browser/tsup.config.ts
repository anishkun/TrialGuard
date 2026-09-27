import { defineConfig } from 'tsup';

export default defineConfig([
  // npm: ESM + CJS with types. Dependencies stay external so the host bundler dedupes them.
  {
    entry: { index: 'src/index.ts' },
    format: ['esm', 'cjs'],
    dts: true,
    target: 'es2019',
    clean: true,
    sourcemap: true,
  },
  // CDN: one self-contained, minified IIFE (`<script src=".../v1/trialguard.js" async>`).
  {
    entry: { trialguard: 'src/cdn.ts' },
    format: ['iife'],
    target: 'es2019',
    minify: true,
    noExternal: [/.*/],
    outExtension: () => ({ js: '.js' }),
    sourcemap: true,
  },
]);
