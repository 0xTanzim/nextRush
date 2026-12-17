import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';

import { PACKAGE_NAME_REGEX } from './constants.js';
import { ScaffoldError } from './errors.js';
import type { FileMap, PackageManager } from './types.js';

export function validateProjectName(name: string): string | undefined {
  if (!name) return 'Project name is required';
  if (!PACKAGE_NAME_REGEX.test(name)) {
    return 'Invalid package name. Use lowercase letters, digits, hyphens, dots, or underscores.';
  }
  return undefined;
}

export function writeFiles(targetDir: string, files: FileMap): void {
  const absDir = resolve(targetDir);
  mkdirSync(absDir, { recursive: true });
  const realBase = realpathSync(absDir);
  const realBasePrefix = realBase.endsWith(sep) ? realBase : `${realBase}${sep}`;

  for (const [relativePath, content] of files) {
    const filePath = resolve(absDir, relativePath);
    const rel = relative(absDir, filePath);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
      throw new ScaffoldError(
        'SCAFFOLD_PATH_ESCAPE',
        `Scaffold file path escapes target directory: ${relativePath}`,
        { status: 400 },
      );
    }
    const dir = dirname(filePath);
    mkdirSync(dir, { recursive: true });
    const realDir = realpathSync(dir);
    if (realDir !== realBase && !realDir.startsWith(realBasePrefix)) {
      throw new ScaffoldError(
        'SCAFFOLD_SYMLINK_ESCAPE',
        `Scaffold directory symlink escapes target directory: ${relativePath}`,
        { status: 400 },
      );
    }
    if (existsSync(filePath) && lstatSync(filePath).isSymbolicLink()) {
      throw new ScaffoldError(
        'SCAFFOLD_SYMLINK_OVERWRITE',
        `Scaffold refuses to overwrite symlink target: ${relativePath}`,
        { status: 400 },
      );
    }
    writeFileSync(filePath, content, 'utf-8');
  }
}

export function isDirectoryEmpty(dir: string): boolean {
  if (!existsSync(dir)) return true;
  const entries = readdirSync(dir);
  return entries.length === 0;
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
