import type { HttpMethod } from '@nextrush/types';
import type { HandlerEntry, TrieNode } from './segment-trie';
import { matchNodeIndexedPooled, type WalkPool } from './walk-pool';

export type { WalkFrame, WalkPool } from './walk-pool';
export { createWalkPool } from './walk-pool';

export function decodeParam(value: string, decode: boolean): string {
  if (!decode || !value.includes('%')) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function segmentAt(path: string, start: number): string {
  const slashPos = path.indexOf('/', start);
  return slashPos === -1 ? path.slice(start) : path.slice(start, slashPos);
}

export function isProvablyLowerAscii(path: string): boolean {
  for (let i = 0; i < path.length; i++) {
    const c = path.charCodeAt(i);
    if ((c >= 0x41 && c <= 0x5a) || c > 0x7f) return false;
  }
  return true;
}

export function foldSegment(segment: string, foldSegments: boolean): string {
  if (!foldSegments || isProvablyLowerAscii(segment)) return segment;
  return segment.toLowerCase();
}

export function mayHaveDotSegment(path: string): boolean {
  for (let i = 0; i < path.length; i++) {
    const c = path.charCodeAt(i);
    if (c === 0x2e || c === 0x5c || c === 0x25 || c === 0x00) return true;
  }
  return false;
}

export function collapseAndStrip(path: string, strict: boolean): string {
  let normalized = path;

  if (normalized.includes('//')) {
    normalized = normalized.replace(/\/+/g, '/');
  }

  if (!strict && normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }

  return normalized;
}

export function normalizePathForMatch(
  path: string,
  caseSensitive: boolean,
  strict: boolean
): string {
  const folded = caseSensitive || isProvablyLowerAscii(path) ? path : path.toLowerCase();
  return collapseAndStrip(folded, strict);
}

export function matchNodeIndexed(
  root: TrieNode,
  path: string,
  startPos: number,
  bindNames: string[],
  bindValues: string[],
  method: HttpMethod,
  decode: boolean,
  foldSegments: boolean,
  pool?: WalkPool,
  segCount = -1,
  strictTrailing = false
): HandlerEntry | null {
  return matchNodeIndexedPooled(
    root,
    path,
    startPos,
    bindNames,
    bindValues,
    method,
    decode,
    foldSegments,
    pool,
    segCount,
    strictTrailing
  );
}
