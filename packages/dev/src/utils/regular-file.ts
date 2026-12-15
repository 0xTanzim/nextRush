import {
  chmodSync,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
} from 'node:fs';

export type RegularFileResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: 'not-regular' }
  | { readonly ok: false; readonly reason: 'too-large'; readonly size: number };

export interface RegularFileOptions {
  readonly maxBytes: number;
  readonly followSymlinks?: boolean;
}

const IS_POSIX = process.platform !== 'win32';
const NOFOLLOW_FLAG = IS_POSIX ? constants.O_NOFOLLOW : 0;
const NONBLOCK_FLAG = IS_POSIX ? constants.O_NONBLOCK : 0;

export function errnoCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string'
    ? err.code
    : undefined;
}

export function ensureSafePrivateDir(dir: string): boolean {
  let mkdirFailed = false;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch (err) {
    const code = errnoCode(err);
    if (code === 'EEXIST' || code === 'ENOTDIR' || code === 'EACCES' || code === 'EPERM' || code === 'ENOENT') {
      mkdirFailed = true;
    } else {
      throw err;
    }
  }
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  if (!IS_POSIX || typeof constants.O_NOFOLLOW !== 'number' || typeof constants.O_DIRECTORY !== 'number') {
    let dirStat;
    try {
      dirStat = lstatSync(dir);
    } catch (err) {
      if (mkdirFailed && errnoCode(err) === 'ENOENT') return false;
      throw err;
    }
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      return false;
    }
    if (uid !== undefined && dirStat.uid !== uid) {
      return false;
    }
    if (IS_POSIX && (dirStat.mode & 0o077) !== 0) {
      chmodSync(dir, 0o700);
      dirStat = lstatSync(dir);
      if (dirStat.isSymbolicLink() || !dirStat.isDirectory() || (dirStat.mode & 0o077) !== 0) {
        return false;
      }
    }
    return true;
  }
  let fd: number;
  try {
    fd = openSync(dir, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY);
  } catch (err) {
    const code = errnoCode(err);
    if (code === 'ELOOP' || code === 'ENOTDIR' || code === 'EACCES' || (mkdirFailed && code === 'ENOENT')) return false;
    throw err;
  }
  try {
    let dirStat = fstatSync(fd);
    if (!dirStat.isDirectory()) return false;
    if (uid !== undefined && dirStat.uid !== uid) return false;
    if ((dirStat.mode & 0o077) !== 0) {
      fchmodSync(fd, 0o700);
      dirStat = fstatSync(fd);
      if (!dirStat.isDirectory()) return false;
      if (uid !== undefined && dirStat.uid !== uid) return false;
      if ((dirStat.mode & 0o077) !== 0) return false;
    }
    return true;
  } finally {
    closeSync(fd);
  }
}

export function readRegularFileBounded(path: string, options: RegularFileOptions): RegularFileResult {
  const noFollow = options.followSymlinks === false ? NOFOLLOW_FLAG : 0;
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | NONBLOCK_FLAG | noFollow);
  } catch (err) {
    const code = errnoCode(err);
    if (code === 'ELOOP' || code === 'EISDIR') return { ok: false, reason: 'not-regular' };
    throw err;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return { ok: false, reason: 'not-regular' };
    if (options.followSymlinks === false && !IS_POSIX && lstatSync(path).isSymbolicLink()) {
      return { ok: false, reason: 'not-regular' };
    }
    if (st.size > options.maxBytes) return { ok: false, reason: 'too-large', size: st.size };
    return { ok: true, text: readFileSync(fd, 'utf8') };
  } finally {
    closeSync(fd);
  }
}
