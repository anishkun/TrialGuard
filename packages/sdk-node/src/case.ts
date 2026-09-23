/** snake_case ⇄ camelCase for the wire format. `metadata` holds customer keys and is never renamed. */

const PRESERVE = new Set(['metadata']);

const toCamel = (k: string) => k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const toSnake = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([a-z])(\d)/g, '$1_$2').toLowerCase();

export function camelize<T>(value: unknown): T {
  return convert(value, toCamel) as T;
}

export function snakify<T>(value: unknown): T {
  return convert(value, toSnake) as T;
}

function convert(value: unknown, rename: (k: string) => string): unknown {
  if (Array.isArray(value)) return value.map((v) => convert(v, rename));
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const key = rename(k);
    out[key] = PRESERVE.has(k) || PRESERVE.has(key) ? v : convert(v, rename);
  }
  return out;
}
