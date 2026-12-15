import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { synthesizeStaticInject } from './di-static-inject.mjs';

const require = createRequire(import.meta.url);
/** @type {{ transformSync: (src: string, opts: import('@swc/core').Options) => { code: string }, parseSync: (src: string, opts?: import('@swc/core').ParseOptions) => import('@swc/core').Module } | undefined} */
let _swc;
/** @returns {{ transformSync: (src: string, opts: import('@swc/core').Options) => { code: string }, parseSync: (src: string, opts?: import('@swc/core').ParseOptions) => import('@swc/core').Module }} */
function getSwc() {
  _swc ??= /** @type {{ transformSync: (src: string, opts: import('@swc/core').Options) => { code: string }, parseSync: (src: string, opts?: import('@swc/core').ParseOptions) => import('@swc/core').Module }} */ (
    require('@swc/core')
  );
  return _swc;
}

const envCacheDir = process.env.NEXTRUSH_SWC_CACHE_DIR;
const SWC_CACHE_DIR =
  envCacheDir !== undefined && envCacheDir.length > 0
    ? envCacheDir
    : join(process.cwd(), 'node_modules', '.cache', 'nextrush-swc');
let cacheDirReady = false;

function ensureSafeCacheDir() {
  if (cacheDirReady) return true;
  let mkdirFailed = false;
  try {
    mkdirSync(SWC_CACHE_DIR, { recursive: true, mode: 0o700 });
  } catch (err) {
    const code = typeof err === 'object' && err !== null && 'code' in err ? err.code : undefined;
    if (code === 'EEXIST' || code === 'ENOTDIR' || code === 'EACCES' || code === 'EPERM' || code === 'ENOENT') {
      mkdirFailed = true;
    } else {
      throw err;
    }
  }
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  const isPosix = process.platform !== 'win32';
  if (!isPosix || typeof constants.O_NOFOLLOW !== 'number' || typeof constants.O_DIRECTORY !== 'number') {
    let dirStat;
    try {
      dirStat = lstatSync(SWC_CACHE_DIR);
    } catch (err) {
      const code = typeof err === 'object' && err !== null && 'code' in err ? err.code : undefined;
      if (mkdirFailed && code === 'ENOENT') return false;
      throw err;
    }
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      return false;
    }
    if (uid !== undefined && dirStat.uid !== uid) {
      return false;
    }
    if (isPosix && (dirStat.mode & 0o077) !== 0) {
      chmodSync(SWC_CACHE_DIR, 0o700);
      dirStat = lstatSync(SWC_CACHE_DIR);
      if (dirStat.isSymbolicLink() || !dirStat.isDirectory() || (dirStat.mode & 0o077) !== 0) {
        return false;
      }
    }
    cacheDirReady = true;
    return true;
  }
  let fd;
  try {
    fd = openSync(SWC_CACHE_DIR, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY);
  } catch (err) {
    const code = typeof err === 'object' && err !== null && 'code' in err ? err.code : undefined;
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
    cacheDirReady = true;
    return true;
  } finally {
    closeSync(fd);
  }
}

/**
 * @param {string} source
 * @param {string} filename
 * @returns {string}
 */
function transformSource(source, filename) {
  const swc = getSwc();
  const synthesized = synthesizeStaticInject(source, filename, swc);
  for (const diag of synthesized.diagnostics) {
    console.warn(`[nextrush/dev] ${diag.message}`);
  }
  return swc.transformSync(synthesized.code, buildHookTransformOptions(filename)).code;
}

/**
 * @param {string} filename
 * @param {string} format
 * @returns {string}
 */
function transformWithCache(filename, format) {
  let srcFd = -1;
  let stamp = '';
  let cachePath = '';
  let code = '';
  try {
    srcFd = openSync(filename, constants.O_RDONLY);
    const st = fstatSync(srcFd);
    stamp = `${String(st.mtimeMs)}:${String(st.size)}:${format}:di2\n`;
    cachePath = join(
      SWC_CACHE_DIR,
      `${createHash('sha1').update(filename).digest('hex')}.cache`
    );
    try {
      if (ensureSafeCacheDir()) {
        const noFollow = process.platform !== 'win32' ? constants.O_NOFOLLOW : 0;
        const cfd = openSync(cachePath, constants.O_RDONLY | noFollow);
        try {
          const cst = fstatSync(cfd);
          if (cst.isFile()) {
            const cached = readFileSync(cfd, 'utf-8');
            if (cached.startsWith(stamp)) {
              return cached.slice(stamp.length);
            }
          }
        } finally {
          closeSync(cfd);
        }
      }
    } catch (err) {
      void err;
    }
    const source = readFileSync(srcFd, 'utf-8');
    code = transformSource(source, filename);
  } finally {
    if (srcFd !== -1) closeSync(srcFd);
  }
  let tmpPath = '';
  try {
    if (ensureSafeCacheDir()) {
      tmpPath = `${cachePath}.${String(process.pid)}.${randomBytes(6).toString('hex')}.tmp`;
      writeFileSync(tmpPath, stamp + code, { encoding: 'utf-8', flag: 'wx', mode: 0o600 });
      renameSync(tmpPath, cachePath);
      tmpPath = '';
    }
  } catch (err) {
    void err;
    if (tmpPath) {
      try {
        unlinkSync(tmpPath);
      } catch (cleanupErr) {
        void cleanupErr;
      }
    }
  }
  return code;
}

const TRANSFORMABLE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts']);

const PASSTHROUGH_SUFFIXES = ['.d.ts', '.d.mts', '.d.cts'];

/**
 * Whether a file path (or file URL string) names a TypeScript source this hook owns.
 * Exported for unit tests; the hook entry points use it internally.
 *
 * @param {string} pathOrUrl
 * @returns {boolean}
 */
export function isTransformableFile(pathOrUrl) {
  const path = pathOrUrl.startsWith('file:') ? fileURLToPath(new URL(pathOrUrl)) : pathOrUrl;
  const lower = path.toLowerCase();
  if (PASSTHROUGH_SUFFIXES.some((suffix) => lower.endsWith(suffix))) return false;
  const dot = lower.lastIndexOf('.');
  if (dot === -1) return false;
  return TRANSFORMABLE_EXTENSIONS.has(lower.slice(dot));
}

/**
 * Build the `@swc/core` transform options for one file.
 * Constants mirror `buildSwcTransformOptions` (see module docblock for why they live here).
 * Exported for unit tests.
 *
 * @param {string} filename
 * @returns {import('@swc/core').Options}
 */
export function buildHookTransformOptions(filename) {
  const lower = filename.toLowerCase();
  return {
    filename,
    jsc: {
      parser: {
        syntax: 'typescript',
        tsx: lower.endsWith('.tsx'),
        decorators: true,
      },
      target: 'es2022',
      transform: {
        legacyDecorator: true,
        decoratorMetadata: true,
      },
      keepClassNames: true,
    },
    module: {
      type: lower.endsWith('.cts') ? 'commonjs' : 'es6',
    },
    sourceMaps: 'inline',
  };
}

/**
 * Whether a module *specifier* (not just a path) can name a file this hook owns:
 * relative/absolute paths and file URLs with a transformable extension. Bare package
 * specifiers are never handled here — their resolution belongs to Node.
 *
 * @param {string} specifier
 * @returns {boolean}
 */
function isResolvableTsSpecifier(specifier) {
  if (
    !specifier.startsWith('./') &&
    !specifier.startsWith('../') &&
    !specifier.startsWith('/') &&
    !specifier.startsWith('file:')
  ) {
    return false;
  }
  return isTransformableFile(specifier);
}

/**
 * TypeScript sources are authored with `.js`-style relative specifiers (verbatim module
 * syntax: `./config/index.js` meaning `./config/index.ts`) — the previous loader
 * resolved those back to their `.ts` counterparts, and generated projects rely on it
 * (see `cross-runtime-parity-smoke.test.ts`). When default resolution fails for a
 * relative/absolute specifier with a JS-ish extension, retry with TS counterparts.
 */
/**
 * @type {Record<string, string[] | undefined>}
 */
const JS_TO_TS_EXTENSIONS = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
};

/**
 * @param {string} specifier
 * @param {string[]} extensions
 * @returns {string[]}
 */
function withSwappedExtension(specifier, extensions) {
  const dot = specifier.lastIndexOf('.');
  const stem = specifier.slice(0, dot);
  return extensions.map((ext) => `${stem}${ext}`);
}

/**
 * Read the loader-relevant `code` off a caught resolution failure without letting an
 * `any`-typed catch variable leak into the logic below (the repo lints this file with
 * type-aware rules).
 *
 * @param {unknown} error
 * @returns {string | undefined}
 */
function resolutionErrorCode(error) {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = /** @type {{ code?: unknown }} */ (error).code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * Node `resolve` hook: give TS extensions an explicit format when Node cannot.
 *
 * @param {string} specifier
 * @param {{ parentURL: string }} context
 * @param {(specifier: string, context: object) => Promise<{ url: string, format?: string }>} nextResolve
 * @returns {Promise<{ url: string, format?: string, shortCircuit?: boolean }>}
 */
/**
 * @param {string} specifierOrCandidate
 * @param {string | undefined} parentURL
 * @returns {{ url: string, format: string, shortCircuit: boolean }}
 */
function resolveUnknownExtResult(specifierOrCandidate, parentURL) {
  const url = String(new URL(specifierOrCandidate, parentURL));
  return {
    url,
    format: url.toLowerCase().endsWith('.cts') ? 'commonjs' : 'module',
    shortCircuit: true,
  };
}

/**
 * @param {string} specifier
 * @returns {readonly string[] | undefined}
 */
function getTsRetryCandidates(specifier) {
  const lower = specifier.toLowerCase();
  const dot = lower.lastIndexOf('.');
  return dot !== -1 &&
    (specifier.startsWith('./') ||
      specifier.startsWith('../') ||
      specifier.startsWith('/') ||
      specifier.startsWith('file:'))
    ? JS_TO_TS_EXTENSIONS[lower.slice(dot)]
    : undefined;
}

/**
 * Synchronous `resolve` hook for `module.registerHooks` (in-thread, Node >= 22.15).
 *
 * @param {string} specifier
 * @param {{ parentURL?: string }} context
 * @param {(specifier: string, context: object) => { url: string, format?: string, shortCircuit?: boolean }} nextResolve
 * @returns {{ url: string, format?: string, shortCircuit?: boolean }}
 */
export function resolveSync(specifier, context, nextResolve) {
  try {
    return nextResolve(specifier, context);
  } catch (error) {
    if (isResolvableTsSpecifier(specifier) && resolutionErrorCode(error) === 'ERR_UNKNOWN_FILE_EXTENSION') {
      return resolveUnknownExtResult(specifier, context.parentURL);
    }
    const candidates = getTsRetryCandidates(specifier);
    if (candidates) {
      for (const candidate of withSwappedExtension(specifier, candidates)) {
        try {
          const resolved = nextResolve(candidate, context);
          return { ...resolved, shortCircuit: true };
        } catch (candidateError) {
          if (resolutionErrorCode(candidateError) === 'ERR_UNKNOWN_FILE_EXTENSION') {
            return resolveUnknownExtResult(candidate, context.parentURL);
          }
        }
      }
    }
    throw error;
  }
}

/**
 * Node `resolve` hook (async fallback for `module.register`).
 *
 * @param {string} specifier
 * @param {{ parentURL?: string }} context
 * @param {(specifier: string, context: object) => Promise<{ url: string, format?: string, shortCircuit?: boolean }>} nextResolve
 * @returns {Promise<{ url: string, format?: string, shortCircuit?: boolean }>}
 */
export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    if (isResolvableTsSpecifier(specifier) && resolutionErrorCode(error) === 'ERR_UNKNOWN_FILE_EXTENSION') {
      return resolveUnknownExtResult(specifier, context.parentURL);
    }
    const candidates = getTsRetryCandidates(specifier);
    if (candidates) {
      for (const candidate of withSwappedExtension(specifier, candidates)) {
        try {
          const resolved = await nextResolve(candidate, context);
          return { ...resolved, shortCircuit: true };
        } catch (candidateError) {
          if (resolutionErrorCode(candidateError) === 'ERR_UNKNOWN_FILE_EXTENSION') {
            return resolveUnknownExtResult(candidate, context.parentURL);
          }
        }
      }
    }
    throw error;
  }
}

/**
 * Synchronous `load` hook for `module.registerHooks` (in-thread, Node >= 22.15).
 *
 * @param {string} url
 * @param {object} context
 * @param {(url: string, context: object) => { format?: string, source?: string | Uint8Array, shortCircuit?: boolean }} nextLoad
 * @returns {{ format?: string, source?: string | Uint8Array, shortCircuit?: boolean }}
 */
export function loadSync(url, context, nextLoad) {
  if (!url.startsWith('file:') || !isTransformableFile(url)) {
    return nextLoad(url, context);
  }
  const filename = fileURLToPath(url);
  if (/[/\\]node_modules[/\\]/.test(filename)) {
    return nextLoad(url, context);
  }
  const format = filename.toLowerCase().endsWith('.cts') ? 'commonjs' : 'module';
  return {
    format,
    source: transformWithCache(filename, format),
    shortCircuit: true,
  };
}

/**
 * Node `load` hook: transform owned TypeScript sources, pass everything else through.
 *
 * @param {string} url
 * @param {object} context
 * @param {(url: string, context: object) => Promise<{ format?: string, source?: string | Uint8Array, shortCircuit?: boolean }>} nextLoad
 * @returns {Promise<{ format?: string, source?: string | Uint8Array, shortCircuit?: boolean }>}
 */
export function load(url, context, nextLoad) {
  if (!url.startsWith('file:') || !isTransformableFile(url)) {
    return nextLoad(url, context);
  }
  const filename = fileURLToPath(url);
  if (/[/\\]node_modules[/\\]/.test(filename)) {
    return nextLoad(url, context);
  }
  const format = filename.toLowerCase().endsWith('.cts') ? 'commonjs' : 'module';
  return Promise.resolve({
    format,
    source: transformWithCache(filename, format),
    shortCircuit: true,
  });
}
