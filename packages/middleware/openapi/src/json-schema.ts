import type { StandardSchemaV1 } from '@nextrush/types';
import { readDataProperty } from '@nextrush/http-codec/metadata';
import { readStandardSchema } from '@nextrush/schema';
import type { SchemaConverter } from './types.js';

export type SchemaDirection = 'input' | 'output';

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

function extractFn(mod: unknown, name: string): ((arg: unknown, opts?: unknown) => unknown) | undefined {
  if (mod === null || (typeof mod !== 'object' && typeof mod !== 'function')) {
    return undefined;
  }
  const candidate = readDataProperty(mod, name);
  return typeof candidate === 'function' ? (candidate as (arg: unknown, opts?: unknown) => unknown) : undefined;
}

const DENIED_SCHEMA_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function stripNestedDollarSchema(
  value: unknown,
  seen = new WeakSet<object>()
): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return {};
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => stripNestedDollarSchema(item, seen));
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === '$schema' || DENIED_SCHEMA_KEYS.has(k)) continue;
      out[k] = stripNestedDollarSchema(v, seen);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

export type SchemaIo = 'input' | 'output';

export async function defaultConvert(
  schema: StandardSchemaV1,
  io: SchemaIo = 'output'
): Promise<unknown> {
  const snap = readStandardSchema(schema);
  if (snap === undefined) return {};

  if (snap.jsonSchema !== null && typeof snap.jsonSchema === 'object') {
    const first = io;
    const second: SchemaIo = io === 'input' ? 'output' : 'input';
    const primary = readDataProperty(snap.jsonSchema, first);
    if (typeof primary === 'function') {
      return (primary as (opts: { target: string }) => unknown).call(snap.jsonSchema, {
        target: 'draft-2020-12',
      });
    }
    const fallback = readDataProperty(snap.jsonSchema, second);
    if (typeof fallback === 'function') {
      return (fallback as (opts: { target: string }) => unknown).call(snap.jsonSchema, {
        target: 'draft-2020-12',
      });
    }
  }

  const vendor = snap.vendor;

  if (vendor === 'arktype') {
    const method = extractFn(schema, 'toJsonSchema');
    if (method) return (method as () => unknown).call(schema);
    return {};
  }

  if (Object.hasOwn(FREE_FN_CONVERTERS, vendor)) {
    const entry = FREE_FN_CONVERTERS[vendor]!;
    try {
      const mod = await loadVendorModule(entry.specifier);
      const convert = extractFn(mod, entry.fn);
      if (convert) {
        if (vendor === 'zod' && io === 'input') {
          return convert(schema, { io: 'input' });
        }
        return convert(schema);
      }
    } catch {
      return {};
    }
  }

  return {};
}

export function resolveConverter(override?: SchemaConverter): SchemaConverter {
  return override ?? defaultConvert;
}
