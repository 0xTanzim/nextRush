import type { StandardSchemaV1 } from '@nextrush/types';
import type { SchemaConverter } from './types.js';

const FREE_FN_CONVERTERS: Readonly<Record<string, { specifier: string; fn: string }>> = {
  zod: { specifier: 'zod', fn: 'toJSONSchema' },
  valibot: { specifier: '@valibot/to-json-schema', fn: 'toJsonSchema' },
};

const MODULE_CACHE = new Map<string, Promise<unknown>>();

function loadVendorModule(specifier: string): Promise<unknown> {
  const cached = MODULE_CACHE.get(specifier);
  if (cached !== undefined) return cached;
  const loading = import(specifier).catch((err: unknown) => {
    MODULE_CACHE.delete(specifier);
    throw err;
  });
  MODULE_CACHE.set(specifier, loading);
  return loading;
}

function extractFn(mod: unknown, name: string): ((arg: unknown) => unknown) | undefined {
  if (mod && typeof mod === 'object' && name in mod) {
    const candidate = (mod as Record<string, unknown>)[name];
    if (typeof candidate === 'function') return candidate as (arg: unknown) => unknown;
  }
  return undefined;
}

interface StandardJsonSchemaProps {
  readonly jsonSchema?: {
    readonly input?: (opts: { target: string }) => unknown;
    readonly output?: (opts: { target: string }) => unknown;
  };
}

const DENIED_SCHEMA_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function stripNestedDollarSchema(
  value: unknown,
  _isRoot = true,
  seen = new WeakSet<object>()
): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return {};
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => stripNestedDollarSchema(item, false, seen));
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === '$schema' || DENIED_SCHEMA_KEYS.has(k)) continue;
      out[k] = stripNestedDollarSchema(v, false, seen);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

export async function defaultConvert(schema: StandardSchemaV1): Promise<unknown> {
  const std = schema['~standard'] as StandardSchemaV1['~standard'] & StandardJsonSchemaProps;

  if (std.jsonSchema) {
    if (typeof std.jsonSchema.output === 'function') {
      return std.jsonSchema.output({ target: 'draft-2020-12' });
    }
    if (typeof std.jsonSchema.input === 'function') {
      return std.jsonSchema.input({ target: 'draft-2020-12' });
    }
  }

  const vendor = std.vendor;

  if (vendor === 'arktype') {
    const method = extractFn(schema, 'toJsonSchema');
    if (method) return (schema as unknown as { toJsonSchema(): unknown }).toJsonSchema();
    return {};
  }

  const entry = FREE_FN_CONVERTERS[vendor];
  if (entry) {
    try {
      const mod = await loadVendorModule(entry.specifier);
      const convert = extractFn(mod, entry.fn);
      if (convert) return convert(schema);
    } catch {
      return {};
    }
  }

  return {};
}

export function resolveConverter(override?: SchemaConverter): SchemaConverter {
  return override ?? defaultConvert;
}
