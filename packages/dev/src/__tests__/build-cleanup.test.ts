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

    testDir = path.join(cwd, `.nextrush-test-cleanup-${Date.now()}`);
    await fs.mkdir(testDir, { recursive: true });
  });

  afterEach(async () => {
    const fs = await import( NODE_FS_PROMISES);
    await fs.rm(testDir, { recursive: true, force: true });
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

  it('refuses to follow a symlink target pointing outside the workspace', async () => {
    const fs = await import(NODE_FS_PROMISES);
    const path = await import(NODE_PATH);
    const os = await import('node:os');

    const victimDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nextrush-victim-target-'));
    try {
      const sentinel = path.join(victimDir, 'keep.txt');
      await fs.writeFile(sentinel, 'do-not-delete');

      const linkPath = path.join(testDir, 'dist');
      await fs.symlink(victimDir, linkPath, 'dir');

      await expect(cleanDirectory('dist', testDir)).rejects.toMatchObject({
        code: 'DEV_CLEANUP_UNSAFE_PATH',
      });
      expect(await fs.readFile(sentinel, 'utf8')).toBe('do-not-delete');
    } finally {
      await fs.rm(victimDir, { recursive: true, force: true });
    }
  });

  it('refuses to clean a nested path through a symlink ancestor pointing outside the workspace', async () => {
    const fs = await import(NODE_FS_PROMISES);
    const path = await import(NODE_PATH);
    const os = await import('node:os');

    const victimDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nextrush-victim-ancestor-'));
    try {
      const nestedVictim = path.join(victimDir, 'nested');
      await fs.mkdir(nestedVictim, { recursive: true });
      const sentinel = path.join(nestedVictim, 'keep.txt');
      await fs.writeFile(sentinel, 'still-here');

      await fs.symlink(victimDir, path.join(testDir, 'sub'), 'dir');

      await expect(cleanDirectory('sub/nested', testDir)).rejects.toMatchObject({
        code: 'DEV_CLEANUP_UNSAFE_PATH',
      });
      expect(await fs.readFile(sentinel, 'utf8')).toBe('still-here');

      await expect(cleanDirectory('sub/missing-child', testDir)).rejects.toMatchObject({
        code: 'DEV_CLEANUP_UNSAFE_PATH',
      });
    } finally {
      await fs.rm(victimDir, { recursive: true, force: true });
    }
  });

  it('refuses to clean a dangling symlink target', async () => {
    const fs = await import(NODE_FS_PROMISES);
    const path = await import(NODE_PATH);
    const os = await import('node:os');

    const missingTarget = path.join(os.tmpdir(), `nextrush-missing-${Date.now()}`);
    await fs.symlink(missingTarget, path.join(testDir, 'dist'), 'dir');

    await expect(cleanDirectory('dist', testDir)).rejects.toMatchObject({
      code: 'DEV_CLEANUP_UNSAFE_PATH',
    });
  });

  it('succeeds as a no-op when target directory does not exist inside workspace', async () => {
    await expect(cleanDirectory('nonexistent-dist', testDir)).resolves.toBeUndefined();
  });

  it('refuses to delete a regular file target', async () => {
    const fs = await import(NODE_FS_PROMISES);
    const path = await import(NODE_PATH);

    const filePath = path.join(testDir, 'important.txt');
    await fs.writeFile(filePath, 'keep-me');

    await expect(cleanDirectory('important.txt', testDir)).rejects.toMatchObject({
      code: 'DEV_CLEANUP_UNSAFE_PATH',
      status: 400,
    });
    expect(await fs.readFile(filePath, 'utf8')).toBe('keep-me');
  });

  it('rejects circular symlink ancestors with DEV_CLEANUP_UNSAFE_PATH instead of raw ELOOP', async () => {
    const fs = await import(NODE_FS_PROMISES);
    const path = await import(NODE_PATH);

    const linkA = path.join(testDir, 'a');
    const linkB = path.join(testDir, 'b');
    await fs.symlink(linkB, linkA, 'dir');
    await fs.symlink(linkA, linkB, 'dir');

    await expect(cleanDirectory('a/sub', testDir)).rejects.toMatchObject({
      code: 'DEV_CLEANUP_UNSAFE_PATH',
      status: 400,
    });
  });

  it('rejects a circular symlink working directory with DEV_CLEANUP_UNSAFE_PATH instead of raw ELOOP', async () => {
    const fs = await import(NODE_FS_PROMISES);
    const path = await import(NODE_PATH);

    const linkA = path.join(testDir, 'loop-a');
    const linkB = path.join(testDir, 'loop-b');
    await fs.symlink(linkB, linkA, 'dir');
    await fs.symlink(linkA, linkB, 'dir');

    await expect(cleanDirectory('dist', linkA)).rejects.toMatchObject({
      code: 'DEV_CLEANUP_UNSAFE_PATH',
      status: 400,
    });
  });
});
