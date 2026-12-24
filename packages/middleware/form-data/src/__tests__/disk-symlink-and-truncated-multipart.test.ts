import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DiskStorage, parseMultipart } from '../index';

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
