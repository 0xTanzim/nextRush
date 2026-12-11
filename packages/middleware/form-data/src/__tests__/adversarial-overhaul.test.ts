import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DiskStorage } from '../storage/disk.js';
import { HANDLE_BUFFER } from '../storage/memory.js';

describe('Adversarial overhaul — DiskStorage sibling path traversal (AO-01)', () => {
  it('blocks sibling-prefix directory escape via [HANDLE_BUFFER] and handle()', async () => {
    const base = await mkdtemp(join(tmpdir(), 'nr-formdata-ao01-'));
    const dest = join(base, 'uploads');
    const sibling = join(base, 'uploads-evil');
    const storage = new DiskStorage({
      dest,
      filename: () => '../uploads-evil/pwn.txt',
    });

    const info = {
      fieldName: 'file',
      originalName: 'pwn.txt',
      sanitizedName: 'pwn.txt',
      encoding: '7bit',
      mimeType: 'text/plain',
    };

    try {
      await expect(
        storage[HANDLE_BUFFER](new TextEncoder().encode('owned'), info),
      ).rejects.toThrow(/Path traversal/i);

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('owned'));
          controller.close();
        },
      });
      await expect(storage.handle(stream, info)).rejects.toThrow(/Path traversal/i);

      await expect(stat(join(sibling, 'pwn.txt'))).rejects.toThrow();

      const selfDirStorage = new DiskStorage({
        dest,
        filename: () => '.',
      });
      await expect(
        selfDirStorage[HANDLE_BUFFER](new TextEncoder().encode('x'), info),
      ).rejects.toThrow(/Path traversal/i);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
