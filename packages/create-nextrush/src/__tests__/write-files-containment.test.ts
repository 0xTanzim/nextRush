import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeFiles } from '../utils';

let base: string;
let target: string;
let outside: string;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'nextrush-scaffold-sec-'));
  target = join(base, 'target');
  outside = join(base, 'outside');
  mkdirSync(target);
  mkdirSync(outside);
  symlinkSync(outside, join(target, 'src'));
  writeFileSync(join(outside, 'victim.txt'), 'untouched', 'utf8');
  symlinkSync(join(outside, 'victim.txt'), join(target, 'link.txt'));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

describe('writeFiles containment and symlink defense (NR-RT-021)', () => {
  it('rejects relative path traversal outside targetDir', () => {
    const files = new Map([['../escape.txt', 'evil']]);
    expect(() => writeFiles(target, files)).toThrow(/escapes|traversal|containment|outside/i);
  });

  it('rejects writing through a pre-planted symlinked directory inside targetDir', () => {
    const files = new Map([['src/index.ts', 'evil']]);
    expect(() => writeFiles(target, files)).toThrow(/symlink|outside|containment/i);
  });

  it('rejects overwriting a pre-planted symlinked file inside targetDir', () => {
    const files = new Map([['link.txt', 'overwritten']]);
    expect(() => writeFiles(target, files)).toThrow(/symlink|outside|containment/i);
    expect(readFileSync(join(outside, 'victim.txt'), 'utf8')).toBe('untouched');
  });

  it('writes ordinary nested files inside targetDir', () => {
    const files = new Map([['app/hello.txt', 'ok']]);
    writeFiles(target, files);
    expect(readFileSync(join(target, 'app/hello.txt'), 'utf8')).toBe('ok');
  });
});
