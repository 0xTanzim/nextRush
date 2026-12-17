import { DevError } from '../../errors.js';
import { getCwd } from '../../runtime/index.js';
import { getNodeFsPromises, getNodePath } from '../../runtime/node-modules.js';
import { error } from '../../utils/logger.js';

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
  if (
    relative === '' ||
    path.isAbsolute(relative) ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    relative.startsWith('../') ||
    relative.startsWith('..\\')
  ) {
    throw new DevError(
      'DEV_CLEANUP_UNSAFE_PATH',
      `Refusing to clean outside cwd: ${resolvedDir}\n` +
      `Relative path: ${relative}\n` +
      'The output directory must be strictly inside the project.',
      { status: 400 },
    );
  }

  try {
    await fs.rm(resolvedDir, { recursive: true, force: true });
  } catch (err) {
    error(`Could not clean directory ${resolvedDir}: ${(err as Error).message}`);
    throw err;
  }
}
