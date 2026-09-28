/**
 * The code blocks of docs/quickstart.md, for running in tests (NFR-7.3: copy-pasteable and tested
 * in CI). Blocks are found by what they contain, not by position, and the only edits made before
 * running them are the placeholders a reader would fill in (keys, and the API address of the test
 * server). Each edit must apply exactly once, so a doc change that breaks one fails loudly.
 */
import { readFileSync } from 'node:fs';

const quickstart = readFileSync(new URL('../../../docs/quickstart.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

interface Block {
  lang: string;
  code: string;
}

const blocks: Block[] = [...quickstart.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map((m) => ({ lang: m[1]!, code: m[2]! }));

/** The one block in `lang` that contains `marker`. */
export function block(lang: string, marker: string): string {
  const found = blocks.filter((b) => b.lang === lang && b.code.includes(marker));
  if (found.length !== 1) throw new Error(`docs/quickstart.md: expected one \`${lang}\` block containing ${JSON.stringify(marker)}, found ${found.length}`);
  return found[0]!.code;
}

/** Replace `from` with `to` exactly once. */
export function fill(code: string, from: string | RegExp, to: string): string {
  const count = typeof from === 'string' ? code.split(from).length - 1 : (code.match(new RegExp(from.source, `${from.flags.replace('g', '')}g`)) ?? []).length;
  if (count !== 1) throw new Error(`quickstart block: expected ${String(from)} once, found ${count}`);
  return code.replace(from, to);
}
