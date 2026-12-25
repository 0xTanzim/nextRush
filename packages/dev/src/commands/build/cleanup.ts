import { DevError } from '../../errors.js';
import { getCwd } from '../../runtime/index.js';
import { getNodeFsPromises, getNodePath } from '../../runtime/node-modules.js';
import { error } from '../../utils/logger.js';

function isOutsideRelative(relative: string, path: typeof import('node:path')): boolean {
  return (
    path.isAbsolute(relative) ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    relative.startsWith('../') ||
    relative.startsWith('..\\')
  );
}

function getFsErrorCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: unknown }).code)
    : undefined;
}

function throwUnsafeOnEloop(err: unknown, targetPath: string): void {
  if (getFsErrorCode(err) === 'ELOOP') {
    throw new DevError(
      'DEV_CLEANUP_UNSAFE_PATH',
      `Refusing to clean path with symbolic link loop: ${targetPath}\n` +
      'The output directory and its ancestors must not contain circular symbolic links.',
      { status: 400 },
    );
  }
}

export async function cleanDirectory(dir: string, cwd?: string): Promise<void> {
  const fs = await getNodeFsPromises();
  const path = await getNodePath();

  const workingDir = cwd ?? getCwd();
  const resolvedDir = path.resolve(workingDir, dir);

  if (dir === '.' || dir === '') {
    throw new DevError(
      'DEV_CLEANUP_UNSAFE_PATH',
      `Refusing to clean special path: ${dir}\n` +
      'The output directory must be a specific subdirectory, not cwd itself.',
      { status: 400 },
    );
  }

  if (path.normalize(resolvedDir) === path.normalize(workingDir)) {
    throw new DevError(
      'DEV_CLEANUP_UNSAFE_PATH',
      `Refusing to clean cwd: ${resolvedDir}\n` +
      'The output directory cannot be the current working directory.',
      { status: 400 },
    );
  }

  const relative = path.relative(workingDir, resolvedDir);
  if (relative === '' || isOutsideRelative(relative, path)) {
    throw new DevError(
      'DEV_CLEANUP_UNSAFE_PATH',
      `Refusing to clean outside cwd: ${resolvedDir}\n` +
      `Relative path: ${relative}\n` +
      'The output directory must be strictly inside the project.',
      { status: 400 },
    );
  }

  let realWorkingDir: string;
  try {
    realWorkingDir = await fs.realpath(workingDir);
  } catch (err) {
    throwUnsafeOnEloop(err, workingDir);
    if (getFsErrorCode(err) === 'ENOENT') {
      return;
    }
    throw err;
  }

  const assertInsideRealRoot = (candidateRealPath: string, allowEqual: boolean): void => {
    const realRel = path.relative(realWorkingDir, candidateRealPath);
    if ((!allowEqual && realRel === '') || isOutsideRelative(realRel, path)) {
      throw new DevError(
        'DEV_CLEANUP_UNSAFE_PATH',
        `Refusing to clean outside cwd: ${resolvedDir}\n` +
        `Resolved real path: ${candidateRealPath}\n` +
        'The output directory must be strictly inside the project.',
        { status: 400 },
      );
    }
  };

  let targetStats: { isSymbolicLink(): boolean; isDirectory(): boolean } | undefined;
  try {
    targetStats = await fs.lstat(resolvedDir);
  } catch (err) {
    throwUnsafeOnEloop(err, resolvedDir);
    const code = getFsErrorCode(err);
    if (code !== 'ENOENT' && code !== 'ENOTDIR') {
      throw err;
    }
  }

  if (targetStats !== undefined) {
    if (targetStats.isSymbolicLink()) {
      throw new DevError(
        'DEV_CLEANUP_UNSAFE_PATH',
        `Refusing to clean symlink path: ${resolvedDir}\n` +
        'The output directory must not be a symbolic link.',
        { status: 400 },
      );
    }
    if (!targetStats.isDirectory()) {
      throw new DevError(
        'DEV_CLEANUP_UNSAFE_PATH',
        `Refusing to clean non-directory path: ${resolvedDir}\n` +
        'The output directory must be a directory.',
        { status: 400 },
      );
    }
    let realTarget: string;
    try {
      realTarget = await fs.realpath(resolvedDir);
    } catch (err) {
      throwUnsafeOnEloop(err, resolvedDir);
      throw err;
    }
    assertInsideRealRoot(realTarget, false);
  } else {
    // Reject dangling or escaping symlink ancestors even when the leaf target does not exist yet.
    let ancestor = path.dirname(resolvedDir);
    let verifiedRealAncestor = false;
    for (;;) {
      const ancRel = path.relative(workingDir, ancestor);
      const withinLexicalRoot = ancRel !== '' && !isOutsideRelative(ancRel, path);
      if (withinLexicalRoot) {
        try {
          const ancStats = await fs.lstat(ancestor);
          if (ancStats.isSymbolicLink()) {
            throw new DevError(
              'DEV_CLEANUP_UNSAFE_PATH',
              `Refusing to clean through symlink ancestor: ${ancestor}\n` +
              'The output directory ancestors must not be symbolic links.',
              { status: 400 },
            );
          }
        } catch (err) {
          if (err instanceof DevError) {
            throw err;
          }
          throwUnsafeOnEloop(err, ancestor);
          const code = getFsErrorCode(err);
          if (code !== 'ENOENT' && code !== 'ENOTDIR') {
            throw err;
          }
        }
      }
      if (!verifiedRealAncestor) {
        try {
          const realAncestor = await fs.realpath(ancestor);
          assertInsideRealRoot(realAncestor, true);
          verifiedRealAncestor = true;
        } catch (err) {
          if (err instanceof DevError) {
            throw err;
          }
          throwUnsafeOnEloop(err, ancestor);
          const code = getFsErrorCode(err);
          if (code !== 'ENOENT' && code !== 'ENOTDIR') {
            throw err;
          }
        }
      }
      if (!withinLexicalRoot && verifiedRealAncestor) {
        break;
      }
      const parent = path.dirname(ancestor);
      if (parent === ancestor) {
        if (!verifiedRealAncestor) {
          throw new DevError(
            'DEV_CLEANUP_UNSAFE_PATH',
            `Refusing to clean outside cwd: ${resolvedDir}\n` +
            'No existing ancestor directory resolved inside the project.',
            { status: 400 },
          );
        }
        break;
      }
      ancestor = parent;
    }
    return;
  }

  try {
    await fs.rm(resolvedDir, { recursive: true, force: true });
  } catch (err) {
    error(`Could not clean directory ${resolvedDir}: ${(err as Error).message}`);
    throw err;
  }
}
