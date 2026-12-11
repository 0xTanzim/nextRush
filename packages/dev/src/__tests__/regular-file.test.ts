import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readRegularFileBounded } from '../utils/regular-file.js';

describe('readRegularFileBounded', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'nr-regular-file-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('returns the exact file content when the file is a regular file within the limit', () => {
    const file = path.join(root, 'payload.json');
    writeFileSync(file, '{"ok":true}');

    expect(readRegularFileBounded(file, { maxBytes: 64 })).toEqual({ ok: true, text: '{"ok":true}' });
  });

  it('rejects a directory as not-regular instead of throwing an unhandled EISDIR', () => {
    const dir = path.join(root, 'nested');
    mkdirSync(dir);

    expect(readRegularFileBounded(dir, { maxBytes: 64 })).toEqual({ ok: false, reason: 'not-regular' });
  });

  it('rejects a file larger than the limit and reports its byte size', () => {
    const file = path.join(root, 'big.json');
    writeFileSync(file, 'x'.repeat(100));

    expect(readRegularFileBounded(file, { maxBytes: 10 })).toEqual({ ok: false, reason: 'too-large', size: 100 });
  });

  it('accepts a file exactly at the limit', () => {
    const file = path.join(root, 'edge.txt');
    writeFileSync(file, 'abcd');

    expect(readRegularFileBounded(file, { maxBytes: 4 })).toEqual({ ok: true, text: 'abcd' });
  });

  it.skipIf(process.platform === 'win32')(
    'rejects a symlink when followSymlinks is false, so a manifest cannot redirect the read',
    () => {
      const target = path.join(root, 'secret.txt');
      const link = path.join(root, 'manifest.json');
      writeFileSync(target, 'secret');
      symlinkSync(target, link);

      expect(readRegularFileBounded(link, { maxBytes: 64, followSymlinks: false })).toEqual({
        ok: false,
        reason: 'not-regular',
      });
    },
  );

  it.skipIf(process.platform === 'win32')('follows a symlink when followSymlinks is true (CLI input default)', () => {
    const target = path.join(root, 'real.json');
    const link = path.join(root, 'linked.json');
    writeFileSync(target, '[]');
    symlinkSync(target, link);

    expect(readRegularFileBounded(link, { maxBytes: 64 })).toEqual({ ok: true, text: '[]' });
  });

  it('propagates a missing-file error so callers keep their existing error mapping', () => {
    const missing = path.join(root, 'absent.json');

    let caught: unknown;
    try {
      readRegularFileBounded(missing, { maxBytes: 64 });
    } catch (err) {
      caught = err;
    }

    expect(caught).toMatchObject({ code: 'ENOENT' });
  });
});
