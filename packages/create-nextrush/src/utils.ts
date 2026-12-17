import {
  closeSync,
  constants,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { PACKAGE_NAME_REGEX } from './constants.js';
import { ScaffoldError } from './errors.js';
import type { FileMap, PackageManager } from './types.js';

const WRITE_NOFOLLOW =
  typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0;

export function validateProjectName(name: string): string | undefined {
  if (!name) return 'Project name is required';
  if (!PACKAGE_NAME_REGEX.test(name)) {
    return 'Invalid package name. Use lowercase letters, digits, hyphens, dots, or underscores.';
  }
  return undefined;
}

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return err !== null && typeof err === 'object' && 'code' in err;
}

function assertInsideBase(realPath: string, realBase: string, realBasePrefix: string, relativePath: string): void {
  if (realPath !== realBase && !realPath.startsWith(realBasePrefix)) {
    throw new ScaffoldError(
      'SCAFFOLD_SYMLINK_ESCAPE',
      `Scaffold directory symlink escapes target directory: ${relativePath}`,
      { status: 400 },
    );
  }
}

function rejectSymlinkOverwrite(relativePath: string): never {
  throw new ScaffoldError(
    'SCAFFOLD_SYMLINK_OVERWRITE',
    `Scaffold refuses to overwrite symlink target: ${relativePath}`,
    { status: 400 },
  );
}

function refuseIfSymlinkPath(filePath: string, relativePath: string): void {
  try {
    if (lstatSync(filePath).isSymbolicLink()) {
      rejectSymlinkOverwrite(relativePath);
    }
  } catch (err: unknown) {
    if (!isErrnoException(err) || err.code !== 'ENOENT') throw err;
  }
}

function writeScaffoldFile(filePath: string, content: string, relativePath: string): void {
  if (WRITE_NOFOLLOW === 0) {
    refuseIfSymlinkPath(filePath, relativePath);
  }

  let fd: number;
  try {
    fd = openSync(filePath, constants.O_WRONLY | constants.O_CREAT | WRITE_NOFOLLOW);
  } catch (err: unknown) {
    if (isErrnoException(err) && (err.code === 'ELOOP' || err.code === 'EMLINK')) {
      rejectSymlinkOverwrite(relativePath);
    }
    throw err;
  }
  try {
    ftruncateSync(fd, 0);
    writeFileSync(fd, content, 'utf-8');
  } finally {
    closeSync(fd);
  }
}

export function writeFiles(targetDir: string, files: FileMap): void {
  const absDir = resolve(targetDir);
  mkdirSync(absDir, { recursive: true });
  const realBase = realpathSync(absDir);
  const realBasePrefix = realBase.endsWith(sep) ? realBase : `${realBase}${sep}`;

  for (const [relativePath, content] of files) {
    const filePath = resolve(absDir, relativePath);
    const rel = relative(absDir, filePath);
    if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new ScaffoldError(
        'SCAFFOLD_PATH_ESCAPE',
        `Scaffold file path escapes target directory: ${relativePath}`,
        { status: 400 },
      );
    }

    const segments = rel.split(sep);
    let cursor = absDir;
    for (let i = 0; i < segments.length - 1; i++) {
      cursor = join(cursor, segments[i]!);
      try {
        const st = lstatSync(cursor);
        if (st.isSymbolicLink()) {
          assertInsideBase(realpathSync(cursor), realBase, realBasePrefix, relativePath);
        } else if (!st.isDirectory()) {
          throw new ScaffoldError(
            'SCAFFOLD_PATH_ESCAPE',
            `Scaffold path component is not a directory: ${relativePath}`,
            { status: 400 },
          );
        }
      } catch (err: unknown) {
        if (!isErrnoException(err) || err.code !== 'ENOENT') throw err;
        mkdirSync(cursor);
        assertInsideBase(realpathSync(cursor), realBase, realBasePrefix, relativePath);
      }
    }

    writeScaffoldFile(filePath, content, relativePath);
  }
}

export function isDirectoryEmpty(dir: string): boolean {
  try {
    const entries = readdirSync(dir);
    return entries.length === 0;
  } catch (err: unknown) {
    if (isErrnoException(err) && err.code === 'ENOENT') return true;
    throw err;
  }
}

export function getInstallArgv(pm: PackageManager): readonly [string, ...string[]] {
  switch (pm) {
    case 'pnpm':
      return ['pnpm', 'install'];
    case 'yarn':
      return ['yarn'];
    case 'bun':
      return ['bun', 'install'];
    case 'npm':
      return ['npm', 'install'];
  }
}

export function getInstallCommandLabel(pm: PackageManager): string {
  return getInstallArgv(pm).join(' ');
}

export function getRunCommand(pm: PackageManager): string {
  switch (pm) {
    case 'npm':
      return 'npm run';
    case 'pnpm':
      return 'pnpm';
    case 'yarn':
      return 'yarn';
    case 'bun':
      return 'bun run';
  }
}

export function getStartCommand(pm: PackageManager): string {
  return pm === 'npm' ? 'npm start' : `${getRunCommand(pm)} start`;
}

export function detectPackageManager(): PackageManager {
  const userAgent = process.env.npm_config_user_agent ?? '';

  if (userAgent.startsWith('pnpm')) return 'pnpm';
  if (userAgent.startsWith('yarn')) return 'yarn';
  // capability-exempt: package-manager choice, not a runtime capability decision
  if (userAgent.startsWith('bun')) return 'bun';
  return 'npm';
}

export type PackageManagerSource = 'explicit' | 'detected' | 'runtime-policy';

export function resolvePackageManagerWithSource(
  runtime: 'node' | 'bun' | 'deno',
  explicit?: PackageManager
): { packageManager: PackageManager; source: PackageManagerSource } {
  if (explicit) {
    return { packageManager: explicit, source: 'explicit' };
  }

  // capability-exempt: package-manager implied by scaffold-time runtime choice
  if (runtime === 'bun') {
    return { packageManager: 'bun', source: 'runtime-policy' };
  }

  return { packageManager: detectPackageManager(), source: 'detected' };
}

export function toPackageName(dir: string): string {
  return dir
    .toLowerCase()
    .replace(/[^a-z0-9-._~]/g, '-')
    .replace(/^[._]/, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export function deriveProjectName(directory: string, cwd: string = process.cwd()): string {
  const normalizedDirectory = directory.trim();

  if (normalizedDirectory === '.' || normalizedDirectory === './') {
    return toPackageName(basename(resolve(cwd)));
  }

  return toPackageName(basename(normalizedDirectory));
}
