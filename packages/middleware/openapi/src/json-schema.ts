import type { StandardSchemaV1 } from '@nextrush/types';
import type { SchemaConverter } from './types.js';

const FREE_FN_CONVERTERS: Readonly<Record<string, { specifier: string; fn: string }>> = {
  zod: { specifier: 'zod', fn: 'toJSONSchema' },
  valibot: { specifier: '@valibot/to-json-schema', fn: 'toJsonSchema' },
};

function extractFn(mod: unknown, name: string): ((arg: unknown) => unknown) | undefined {
  if (mod && typeof mod === 'object' && name in mod) {
    const candidate = (mod as Record<string, unknown>)[name];
    if (typeof candidate === 'function') return candidate as (arg: unknown) => unknown;
  }
  return undefined;
}

export async function defaultConvert(schema: StandardSchemaV1): Promise<unknown> {
  const vendor = schema['~standard'].vendor;

  try {
    if (vendor === 'arktype') {
      const method = extractFn(schema, 'toJsonSchema');
      if (method) return (schema as unknown as { toJsonSchema(): unknown }).toJsonSchema();
      return {};
    }

    const entry = FREE_FN_CONVERTERS[vendor];
    if (entry) {
      // Variable specifier → not statically bundled; absence throws → caught.
      const mod: unknown = await import(entry.specifier);
      const convert = extractFn(mod, entry.fn);
      if (convert) return convert(schema);
    }
  } catch (err) {
    void err;
  }

  return {};
}

export function resolveConverter(override?: SchemaConverter): SchemaConverter {
  return override ?? defaultConvert;
}
