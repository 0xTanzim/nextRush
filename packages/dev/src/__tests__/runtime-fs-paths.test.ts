import { describe, expect, it } from 'vitest';
import { resolvePath, joinPath } from '../runtime/fs.js';

const cwd = process.cwd().replace(/\\/g, '/');

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('File System Path Operations', () => {
  it('pins absolute-segment handling to exact strings', () => {
    expect(resolvePath('/absolute/path')).toBe(`${cwd}/absolute/path`);
    expect(resolvePath('a', '/b', 'c')).toBe(`${cwd}/a/b/c`);
    expect(joinPath('/root', 'sub', 'path')).toBe('/root/sub/path');
    expect(joinPath('a', '/b', 'c')).toBe('a/b/c');
  });

  it('matches the slash-join oracle over 200 seeded adversarial segment combos', () => {
    const alphabet = ['a', 'b', '..', '.', '%2e%2e', '%00', 'a\\b', '', '/abs', 'x-y'];
    const rand = mulberry32(0x5eed);
    for (let i = 0; i < 200; i += 1) {
      const segs = Array.from({ length: 1 + Math.floor(rand() * 4) }, () => alphabet[Math.floor(rand() * alphabet.length)] ?? 'a');
      const label = JSON.stringify(segs);
      const resolveExpected = [cwd, ...segs].map((s) => s.replace(/\\/g, '/')).join('/').replace(/\/+/g, '/');
      const joinExpected = segs.join('/').replace(/\/+/g, '/');
      expect(resolvePath(...segs), label).toBe(resolveExpected);
      expect(joinPath(...segs), label).toBe(joinExpected);
    }
  });
});
