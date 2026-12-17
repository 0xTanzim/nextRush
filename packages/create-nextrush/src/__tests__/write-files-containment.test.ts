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

  it('rejects dangling symlinks without creating the outside target', () => {
    const dangling = join(target, 'dangling.txt');
    const missingOutside = join(outside, 'never-created.txt');
    symlinkSync(missingOutside, dangling);
    expect(() => writeFiles(target, new Map([['dangling.txt', 'evil']]))).toThrow(/symlink/i);
    expect(() => readFileSync(missingOutside, 'utf8')).toThrow();
    expect(() => readFileSync(dangling, 'utf8')).toThrow();
  });

  it('refuses symlink overwrite via open(O_NOFOLLOW) without truncating the outside target', () => {
    writeFileSync(join(outside, 'victim2.txt'), 'keep', 'utf8');
    symlinkSync(join(outside, 'victim2.txt'), join(target, 'link2.txt'));
    expect(() => writeFiles(target, new Map([['link2.txt', 'overwritten']]))).toThrow(/symlink/i);
    expect(readFileSync(join(outside, 'victim2.txt'), 'utf8')).toBe('keep');
  });

  it('allows in-target filenames that start with dots but are not parent escapes', () => {
    writeFiles(target, new Map([['..env.local', 'secret=1']]));
    expect(readFileSync(join(target, '..env.local'), 'utf8')).toBe('secret=1');
  });

  it('does not create directories outside target via a planted directory symlink before rejection', () => {
    const planted = join(outside, 'planted-nested');
    expect(() => writeFiles(target, new Map([['src/nested/deep.ts', 'evil']]))).toThrow(/symlink|outside/i);
    expect(() => readFileSync(join(planted, 'deep.ts'), 'utf8')).toThrow();
  });
});
