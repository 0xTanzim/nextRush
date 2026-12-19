import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { findFenceViolations, findFenceViolationsFromRepo } from '../validate-hot-path-fences';

const fence = (file: string) => ({ id: 'fence', file, symbols: ['match'], invariant: 'no per-request ledger allocation' });

describe('validate-hot-path-fences', () => {
  it('rejects declarations that appear only in comments', () => {
    expect(findFenceViolations({ fences: [fence('comment.ts')] }, '/tmp', { read: () => '// function match(path) {}' })).toHaveLength(1);
  });
  it('rejects declarations that appear only inside regex literals', () => {
    expect(findFenceViolations({ fences: [fence('regex.ts')] }, '/tmp', { read: () => 'const re = /export function match() {}/;' })).toHaveLength(1);
  });
  it('does not accept a call site as a declaration', () => {
    expect(findFenceViolations({ fences: [fence('call.ts')] }, '/tmp', { read: () => 'match(path);' })).toHaveLength(1);
  });
  it('rejects missing symbols', () => {
    expect(findFenceViolations({ fences: [fence('missing.ts')] }, '/tmp', { read: () => 'export function other() {}' })).toHaveLength(1);
  });
  it('accepts the live repository manifest', () => {
    expect(findFenceViolationsFromRepo(path.resolve(import.meta.dirname, '../..'))).toEqual([]);
  });
  it('rejects forbidden tokens inside a fenced function body while ignoring comments and sibling functions', () => {
    const fenced = {
      id: 'hot',
      file: 'hot.ts',
      symbols: ['match'],
      invariant: 'no dynamic reflection or maps inside match',
      forbidden: ['Reflect.', 'new Map('],
    };
    const bad = 'export function match(p: string) { const m = new Map(); return Reflect.get(m, p); }';
    expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => bad })).toHaveLength(2);

    const safe = [
      'export function bootHelper() { return new Map(); }',
      'export function match(p: string) { /* new Map() Reflect. */ return p; }',
    ].join('\n');
    expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => safe })).toEqual([]);
  });
});
