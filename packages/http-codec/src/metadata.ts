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
