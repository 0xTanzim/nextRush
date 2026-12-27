import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { writeIpcResultAtomic } from '../subprocess-ipc.js';
import { DevError } from '../../errors.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('writeIpcResultAtomic', () => {
  it.skipIf(process.platform === 'win32')('writes the exact JSON payload with mode 0o600', () => {
    const parent = makeTempDir('nr-ipc-write-');
    const resultFile = join(parent, 'result.json');
    const payload = { ok: true, value: 42, nested: { tags: ['a', 'b'] } };

    writeIpcResultAtomic(resultFile, payload);

    expect(readFileSync(resultFile, 'utf8')).toBe(JSON.stringify(payload));
    expect(statSync(resultFile).mode & 0o777).toBe(0o600);
    expect(readdirSync(parent)).toEqual(['result.json']);
  });

  it.skipIf(process.platform === 'win32')(
    'throws on rename failure and leaves zero .tmp entries in the parent directory',
    () => {
      const parent = makeTempDir('nr-ipc-rename-fail-');
      const resultFile = join(parent, 'result.json');
      mkdirSync(resultFile, { mode: 0o700 });

      let caught: unknown;
      try {
        writeIpcResultAtomic(resultFile, { ok: true });
      } catch (err) {
        caught = err;
      }

      expect((caught as NodeJS.ErrnoException).code).toBe('EISDIR');
      expect(readdirSync(parent).filter((name) => name.endsWith('.tmp'))).toEqual([]);
      expect(readdirSync(parent)).toEqual(['result.json']);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'throws DEV_UNSAFE_IPC_DIR and leaves a symlinked victim parent byte-identical',
    () => {
      const root = makeTempDir('nr-ipc-victim-');
      const victim = join(root, 'victim');
      mkdirSync(victim, { mode: 0o700 });
      writeFileSync(join(victim, 'result.json'), 'victim-bytes');
      writeFileSync(join(victim, 'sentinel.txt'), 'do-not-touch');
      const linkParent = join(root, 'ipc-link');
      symlinkSync(victim, linkParent, 'dir');

      let caught: unknown;
      try {
        writeIpcResultAtomic(join(linkParent, 'result.json'), { ok: true });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(DevError);
      expect((caught as DevError).code).toBe('DEV_UNSAFE_IPC_DIR');
      expect((caught as DevError).status).toBe(500);
      expect(readFileSync(join(victim, 'result.json'), 'utf8')).toBe('victim-bytes');
      expect(readFileSync(join(victim, 'sentinel.txt'), 'utf8')).toBe('do-not-touch');
      expect(readdirSync(victim).sort()).toEqual(['result.json', 'sentinel.txt']);
    },
  );
});
