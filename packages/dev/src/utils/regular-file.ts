import { chmodSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync } from 'node:fs';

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
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let dirStat = lstatSync(dir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    return false;
  }
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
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
