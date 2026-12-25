import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DiskStorage } from '../disk';
import { parseMultipart } from '../index';
import { HANDLE_BUFFER } from '../storage/memory';

let base: string;
let dest: string;
let outside: string;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'nextrush-formdata-sec-'));
  dest = join(base, 'dest');
  outside = join(base, 'outside');
  mkdirSync(dest);
  mkdirSync(outside);
  symlinkSync(outside, join(dest, 'linkdir'));
  writeFileSync(join(outside, 'target.txt'), 'original', 'utf8');
  symlinkSync(join(outside, 'target.txt'), join(dest, 'linkfile.txt'));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

describe('DiskStorage symlink containment (NR-RT-003)', () => {
  it('rejects writing through an intermediate symlinked directory via buffer path', async () => {
    const storage = new DiskStorage({
      dest,
      filename: () => 'linkdir/escape.txt',
    });
    const info = { fieldName: 'file', originalName: 'a.txt', sanitizedName: 'a.txt', encoding: '7bit', mimeType: 'text/plain' };
    await expect(storage.handle(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('evil')); c.close(); } }), info)).rejects.toThrow(/symlink|traversal/i);
  });

  it('rejects overwriting a symlinked file inside dest', async () => {
    const storage = new DiskStorage({
      dest,
      filename: () => 'linkfile.txt',
    });
    const info = { fieldName: 'file', originalName: 'a.txt', sanitizedName: 'a.txt', encoding: '7bit', mimeType: 'text/plain' };
    await expect(storage.handle(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('overwrite')); c.close(); } }), info)).rejects.toThrow(/symlink|traversal/i);
    expect(readFileSync(join(outside, 'target.txt'), 'utf8')).toBe('original');
  });

  it('refuses symlink swap after resolveSafeTargetPath via O_NOFOLLOW without unlinking the symlink or outside target', async () => {
    const swapName = 'race-swap.txt';
    const swapPath = join(dest, swapName);
    const storage = new DiskStorage({
      dest,
      filename: () => swapName,
    });
    const origResolve = (
      storage as unknown as { resolveSafeTargetPath: (info: unknown) => Promise<string> }
    ).resolveSafeTargetPath.bind(storage);
    (
      storage as unknown as { resolveSafeTargetPath: (info: unknown) => Promise<string> }
    ).resolveSafeTargetPath = async (info: unknown) => {
      const resolved = await origResolve(info);
      symlinkSync(join(outside, 'target.txt'), resolved);
      return resolved;
    };

    const info = { fieldName: 'file', originalName: 'a.txt', sanitizedName: 'a.txt', encoding: '7bit', mimeType: 'text/plain' };
    await expect(
      storage[HANDLE_BUFFER](new TextEncoder().encode('race-overwrite'), info)
    ).rejects.toThrow();

    expect(readFileSync(join(outside, 'target.txt'), 'utf8')).toBe('original');
    expect(lstatSync(swapPath).isSymbolicLink()).toBe(true);
  });
});

describe('truncated multipart body rejection (NR-RT-016)', () => {
  it('rejects a multipart upload missing its closing boundary', async () => {
    const boundary = '----TestBoundary123';
    const truncated = new TextEncoder().encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\nContent-Type: text/plain\r\n\r\nhello`
    );
    await expect(parseMultipart(truncated, boundary)).rejects.toThrow(/boundary/i);
  });
});
