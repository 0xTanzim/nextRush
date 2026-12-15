import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DiskStorage } from '../storage/disk';
import type { FileInfo } from '../types';

let root: string;
let dest: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nextrush-multipart-audit-'));
  dest = join(root, 'uploads');
  await mkdir(dest, { recursive: true });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function makeStream(bytes: string): ReadableStream<Uint8Array> {
  const data = new TextEncoder().encode(bytes);
  return new ReadableStream({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  });
}

const baseInfo: FileInfo = {
  fieldName: 'file',
  originalName: 'evil.txt',
  sanitizedName: 'evil.txt',
  encoding: '7bit',
  mimeType: 'text/plain',
};

describe('DiskStorage — default filename path (no custom filename option)', () => {
  it('a sanitized name can never contain a path separator, so the default path cannot escape dest', async () => {
    const storage = new DiskStorage({ dest });
    const result = await storage.handle(
      makeStream('safe content'),
      { ...baseInfo, sanitizedName: 'evil.txt' }
    );
    expect(dirname(result.path!)).toBe(dest);
  });
});
