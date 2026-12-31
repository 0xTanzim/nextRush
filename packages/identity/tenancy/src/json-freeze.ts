import { isForbiddenProtoKey } from '@nextrush/http-codec/metadata';
import { invalidRecordError } from './errors.js';

const MAX_DEPTH = 32;

function freezeValue(value: unknown, activeStack: Set<object>, depth: number): unknown {
  if (value === null) return null;
  const kind = typeof value;
  if (kind === 'string' || kind === 'boolean') return value;
  if (kind === 'number') {
    if (!Number.isFinite(value)) {
      throw invalidRecordError('Tenant data contains a non-finite number');
    }
    return value;
  }
  if (kind !== 'object') {
    throw invalidRecordError(`Tenant data contains a non-JSON value (${kind})`);
  }

  const obj = value as object;
  if (activeStack.has(obj)) {
    throw invalidRecordError('Tenant data contains a cycle');
  }
  if (depth > MAX_DEPTH) {
    throw invalidRecordError('Tenant data exceeds the maximum depth');
  }

  activeStack.add(obj);
  try {
    if (Array.isArray(obj)) {
      if (Object.getOwnPropertySymbols(obj).length > 0) {
        throw invalidRecordError('Tenant data array contains a symbol property key');
      }
      const length = obj.length;
      const ownNames = Object.getOwnPropertyNames(obj);
      if (ownNames.length !== length + 1) {
        throw invalidRecordError('Tenant data array contains extra or sparse keys');
      }
      const out = new Array<unknown>(length);
      for (let i = 0; i < length; i++) {
        const descriptor = Object.getOwnPropertyDescriptor(obj, i);
        if (descriptor === undefined) {
          throw invalidRecordError('Tenant data contains a sparse array');
        }
        if (descriptor.get !== undefined || descriptor.set !== undefined) {
          throw invalidRecordError('Tenant data contains an accessor property');
        }
        out[i] = freezeValue(descriptor.value, activeStack, depth + 1);
      }
      return Object.freeze(out);
    }

    const proto: unknown = Object.getPrototypeOf(obj);
    if (proto !== Object.prototype && proto !== null) {
      throw invalidRecordError('Tenant data contains a non-plain object');
    }
    if (Object.getOwnPropertySymbols(obj).length > 0) {
      throw invalidRecordError('Tenant data contains a symbol property key');
    }

    const out: Record<string, unknown> = {};
    const keys = Object.getOwnPropertyNames(obj);
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(obj, key);
      if (descriptor === undefined) continue;
      if (descriptor.get !== undefined || descriptor.set !== undefined) {
        throw invalidRecordError('Tenant data contains an accessor property');
      }
      if (isForbiddenProtoKey(key)) continue;
      out[key] = freezeValue(descriptor.value, activeStack, depth + 1);
    }
    return Object.freeze(out);
  } finally {
    activeStack.delete(obj);
  }
}

export function strictJsonFreeze<T>(value: unknown): Readonly<T> {
  return freezeValue(value, new Set<object>(), 0) as Readonly<T>;
}

export function assertStrictJson(value: unknown): unknown {
  return freezeValue(value, new Set<object>(), 0);
}
