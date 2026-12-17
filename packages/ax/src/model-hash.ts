import type { CompiledAppIR } from '@nextrush/types';

function fnv1aFeed(hash: number, input: string): number {
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

function fnv1aFeedByte(hash: number, code: number): number {
  return Math.imul(hash ^ code, 0x01000193) >>> 0;
}

export function computeModelHash(ir: CompiledAppIR): string {
  let hash = 0x811c9dc5;
  hash = fnv1aFeed(hash, String(ir.irSchemaVersion));
  hash = fnv1aFeedByte(hash, ir.hasTelemetry ? 0x31 : 0x30);
  hash = fnv1aFeedByte(hash, ir.strict ? 0x31 : 0x30);
  hash = fnv1aFeedByte(hash, ir.caseSensitive ? 0x31 : 0x30);

  for (const r of ir.routes) {
    hash = fnv1aFeedByte(hash, 0x7c);
    hash = fnv1aFeed(hash, r.method);
    hash = fnv1aFeedByte(hash, 0x3a);
    hash = fnv1aFeed(hash, r.pattern);
    hash = fnv1aFeedByte(hash, 0x3a);
    hash = fnv1aFeed(hash, String(r.caps));
    hash = fnv1aFeedByte(hash, 0x3a);
    hash = fnv1aFeed(hash, r.executionTier);
    hash = fnv1aFeedByte(hash, r.autoHead ? 0x31 : 0x30);
  }

  return hash.toString(16).padStart(8, '0');
}
