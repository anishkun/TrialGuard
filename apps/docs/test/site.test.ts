import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { evaluate, REASON_CODES, TEST_INPUTS } from '@trialguard/engine';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const read = (p: string) => readFileSync(join(dist, p), 'utf8');

function allFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? allFiles(p) : [p];
  });
}

describe.runIf(existsSync(dist))('built docs site', () => {
  it('has every page in the sidebar', () => {
    for (const p of ['index.html', 'quickstart/index.html', 'concepts/how-scoring-works/index.html', 'concepts/reason-codes/index.html', 'guides/test-mode/index.html', 'guides/device-cookie/index.html', 'guides/shadow-mode/index.html', 'guides/privacy/index.html', 'sdks/browser/index.html', 'sdks/node/index.html', 'sdks/python/index.html', 'reference/index.html']) {
      expect(existsSync(join(dist, p)), p).toBe(true);
    }
  });

  it('the quickstart is the one in docs/, not a copy that can drift', () => {
    const html = read('quickstart/index.html');
    expect(html).toContain('POST /v1/signups/evaluate');
    expect(html).toContain('tg.setDeviceCookie');
    expect(html).not.toContain('Draft written before the product exists');
  });

  it('documents every reason code the engine can emit', () => {
    const html = read('concepts/reason-codes/index.html');
    for (const code of REASON_CODES) expect(html, code).toContain(code);
  });

  it('lists every test-mode input with the score the engine gives it', () => {
    const html = read('guides/test-mode/index.html');
    for (const t of TEST_INPUTS) {
      expect(html, t.name).toContain(`${t.name}@trialguard.test`);
      expect(html, t.name).toMatch(new RegExp(`${t.name}@trialguard\\.test</code></td>\\s*<td>${evaluate({ signals: t.signals }).score}</td>`));
    }
  });

  it('serves the API contract and a self-hosted Scalar', () => {
    expect(read('openapi.yaml')).toContain('operationId: evaluateSignup');
    expect(existsSync(join(dist, 'scalar/standalone.js'))).toBe(true);
    expect(read('reference/index.html')).toContain('/scalar/standalone.js');
  });

  it('makes no third-party requests (no CDN, no font service)', () => {
    const html = allFiles(dist).filter((f) => f.endsWith('.html')).map((f) => readFileSync(f, 'utf8')).join('\n');
    for (const host of ['cdn.jsdelivr.net', 'unpkg.com', 'fonts.googleapis.com', 'fonts.scalar.com', 'proxy.scalar.com']) {
      expect(html, host).not.toContain(host);
    }
  });

  it('leaves no link pointing at a repository file', () => {
    for (const page of ['quickstart/index.html', 'sdks/node/index.html', 'sdks/python/index.html']) {
      expect(read(page)).not.toMatch(/href="[^"]*\.md"/);
    }
  });
});
