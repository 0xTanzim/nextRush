export const BLOCKED_PROPERTIES = new Set([
  '__proto__',
  'constructor',
  'prototype',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
]);

export function isSafeProperty(name: string): boolean {
  return !BLOCKED_PROPERTIES.has(name);
}

export function readOwnDataProperty(obj: unknown, key: string): unknown {
  if (!obj || typeof obj !== 'object') return undefined;
  if (!isSafeProperty(key)) return undefined;
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  return desc !== undefined && 'value' in desc ? desc.value : undefined;
}
