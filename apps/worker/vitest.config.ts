import { defineConfig } from 'vitest/config';

// These tests start in-process Postgres (PGlite, WASM). When turbo runs every package in
// parallel, startup contends for CPU, so allow more than vitest's 5 s default.
export default defineConfig({ test: { testTimeout: 30_000, hookTimeout: 60_000 } });
