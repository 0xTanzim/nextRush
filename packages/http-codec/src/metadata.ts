export const DEFAULT_MAX_PROTO_DEPTH = 16;

export type DescriptorChainResult =
  | { readonly status: 'found'; readonly descriptor: PropertyDescriptor; readonly isOwn: boolean }
  | { readonly status: 'absent' }
  | { readonly status: 'depth-exceeded' }
  | { readonly status: 'error'; readonly error: unknown };

export function readDescriptorChain(
  target: object,
  key: PropertyKey,
  maxDepth = DEFAULT_MAX_PROTO_DEPTH,
): DescriptorChainResult {
  let cur: object | null = target;
  for (let depth = 0; cur !== null && depth < maxDepth; depth++) {
    let descriptor: PropertyDescriptor | undefined;
    try {
      descriptor = Object.getOwnPropertyDescriptor(cur, key);
    } catch (error) {
      return { status: 'error', error };
    }
    if (descriptor !== undefined) {
      return { status: 'found', descriptor, isOwn: depth === 0 };
    }
    try {
      cur = Object.getPrototypeOf(cur) as object | null;
    } catch (error) {
      return { status: 'error', error };
    }
  }
  if (cur !== null) {
    return { status: 'depth-exceeded' };
  }
  return { status: 'absent' };
}

export function readDataProperty(
  target: object,
  key: PropertyKey,
  maxDepth = DEFAULT_MAX_PROTO_DEPTH,
): unknown {
  const result = readDescriptorChain(target, key, maxDepth);
  if (result.status !== 'found') return undefined;
  return 'value' in result.descriptor ? result.descriptor.value : undefined;
}

export function isPlainMetadataContainer(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  try {
    return !(
      Array.isArray(value) ||
      value instanceof Date ||
      value instanceof RegExp ||
      value instanceof Map ||
      value instanceof Set ||
      value instanceof ArrayBuffer ||
      ArrayBuffer.isView(value)
    );
  } catch {
    return false;
  }
}

export function isForbiddenProtoKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

export function hasForbiddenProtoKeyDeep(root: unknown): boolean {
  if (typeof root !== 'object' || root === null) return false;
  const seen = new WeakSet<object>();
  const stack: object[] = [root];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur === undefined || seen.has(cur)) continue;
    seen.add(cur);
    if (Array.isArray(cur)) {
      for (const item of cur as readonly unknown[]) {
        if (typeof item === 'object' && item !== null) stack.push(item);
      }
      continue;
    }
    const record = cur as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (isForbiddenProtoKey(key)) return true;
      const value = record[key];
      if (typeof value === 'object' && value !== null) stack.push(value);
    }
  }
  return false;
}

export function hasEscapedProtoRisk(text: string): boolean {
  const bs = text.indexOf('\\');
  return (
    (bs !== -1 && text.includes('\\u00', bs)) ||
    text.includes('__proto__') ||
    text.includes('constructor') ||
    text.includes('prototype')
  );
}
