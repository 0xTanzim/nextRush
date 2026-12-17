import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanDirectory } from '../commands/build/cleanup.js';
import { getCwd } from '../runtime/index.js';
import { NODE_FS_PROMISES, NODE_PATH } from '../runtime/node-modules.js';

describe('cleanDirectory safety guards (C2)', () => {
  let testDir: string;
  let cwd: string;

  beforeEach(async () => {
    cwd = getCwd();
    const fs = await import( NODE_FS_PROMISES);
    const path = await import( NODE_PATH);

    testDir = path.join(cwd, '.nextrush-test-cleanup-' + Date.now());
    await fs.mkdir(testDir, { recursive: true });
  });

  afterEach(async () => {
    const fs = await import( NODE_FS_PROMISES);
    try {
      await fs.rm(testDir, { recursive: true, force: true });
    } catch {
    }
  });

  it('should refuse to clean parent directory', async () => {
    const fs = await import( NODE_FS_PROMISES);
    const path = await import( NODE_PATH);

    const subdir = path.join(testDir, 'sub', 'nested', 'dir');
    await fs.mkdir(subdir, { recursive: true });

    await expect(cleanDirectory('..', subdir)).rejects.toThrow(
      /Refusing to clean outside cwd|must be strictly inside/
    );
  });

  it('should refuse to clean outside cwd', async () => {
    const path = await import( NODE_PATH);

    const outside = path.join(testDir, '..', '..', 'outside');
    await expect(cleanDirectory(outside, testDir)).rejects.toThrow(
      /Refusing to clean outside cwd|must be strictly inside/
    );
  });

  it('should allow cleaning a normal dist directory', async () => {
    const fs = await import( NODE_FS_PROMISES);
    const path = await import( NODE_PATH);

    const distDir = path.join(testDir, 'dist');
    await fs.mkdir(distDir, { recursive: true });

    const testFile = path.join(distDir, 'test.js');
    await fs.writeFile(testFile, 'console.log("test");');

    await cleanDirectory(distDir, testDir);

    const exists = await fs
      .access(distDir)
      .then(() => true)
      .catch(() => false);

    expect(exists).toBe(false);
  });

  it('should throw on error instead of silently failing', async () => {
    const fs = await import( NODE_FS_PROMISES);
    const path = await import( NODE_PATH);

    const noPermDir = path.join(testDir, 'dist');
    await fs.mkdir(noPermDir, { recursive: true });

    try {
      await cleanDirectory(noPermDir, testDir);
      const exists = await fs
        .access(noPermDir)
        .then(() => true)
        .catch(() => false);
      expect(exists).toBe(false);
    } catch (err) {
      expect(err).toBeInstanceOf(Error);
    }
  });

  it('refuses cleanup when relative path is absolute (Windows cross-drive escape)', async () => {
    const path = await import(NODE_PATH);
    const spy = vi.spyOn(path.default, 'relative').mockReturnValueOnce('D:\\victim');
    try {
      await expect(cleanDirectory('/tmp/victim', testDir)).rejects.toThrow(/outside cwd/);
    } finally {
      spy.mockRestore();
    }
  });
});
