import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * Request validation straight from api/openapi.yaml, so the contract stays the single source of
 * truth: component schemas are registered with Fastify under their own names and `$ref`s are
 * rewritten from `#/components/schemas/X` to `X#`. OpenAPI-only keywords are stripped.
 */
const SPEC_PATH = new URL('../../../api/openapi.yaml', import.meta.url);
const STRIP = new Set(['example', 'examples', 'nullable', 'discriminator', 'xml', 'externalDocs', 'deprecated']);

export interface ContractSchemas {
  /** Component schemas, `$id`-tagged, ready for `fastify.addSchema`. */
  components: Array<Record<string, unknown>>;
  /** Inline request-body schemas by operationId (for operations without a component body). */
  bodies: Record<string, Record<string, unknown>>;
}

export function loadContract(path: URL = SPEC_PATH): ContractSchemas {
  const spec = parse(readFileSync(path, 'utf8')) as {
    paths: Record<string, Record<string, { operationId?: string; requestBody?: { content?: Record<string, { schema?: unknown }> } }>>;
    components: { schemas: Record<string, unknown> };
  };
  const components = Object.entries(spec.components.schemas).map(([name, schema]) => ({
    ...(rewrite(schema) as Record<string, unknown>),
    $id: name,
  }));
  const bodies: Record<string, Record<string, unknown>> = {};
  for (const ops of Object.values(spec.paths)) {
    for (const op of Object.values(ops)) {
      const schema = op.requestBody?.content?.['application/json']?.schema;
      if (op.operationId && schema) bodies[op.operationId] = rewrite(schema) as Record<string, unknown>;
    }
  }
  return { components, bodies };
}

function rewrite(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(rewrite);
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (STRIP.has(k)) continue;
    if (k === '$ref' && typeof v === 'string' && v.startsWith('#/components/schemas/')) {
      out.$ref = `${v.slice('#/components/schemas/'.length)}#`;
    } else if (k === 'properties' && v && typeof v === 'object') {
      // Property *names* are data, not keywords — never strip them.
      out.properties = Object.fromEntries(Object.entries(v).map(([p, s]) => [p, rewrite(s)]));
    } else {
      out[k] = rewrite(v);
    }
  }
  return out;
}
