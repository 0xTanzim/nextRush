import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { extname, isAbsolute, resolve } from 'node:path';
import { readRuntimeEnvironment } from './engine';
import { assertPositiveSafeInt, parseEnvText, stripForbiddenKeysDeep } from './env-parser';
import { ConfigError, ConfigSourceError } from './errors';
import type { ConfigSource } from './types';

const DEFAULT_MAX_FILE_BYTES = 1_048_576;
const SAFE_NODE_ENV_RE = /^[a-zA-Z0-9._-]+$/;

export interface DotenvFileOptions {
  readonly cwd?: string;
  readonly optional?: boolean;
  readonly secret?: boolean;
  readonly maxBytes?: number;
  readonly maxKeys?: number;
}

export interface JsonFileOptions {
  readonly cwd?: string;
  readonly optional?: boolean;
  readonly secret?: boolean;
  readonly maxBytes?: number;
}

export interface EnvFilesOptions {
  readonly cwd?: string;
  readonly nodeEnv?: string;
  readonly includeRuntimeEnv?: boolean;
  readonly optional?: boolean;
  readonly maxBytes?: number;
  readonly maxKeys?: number;
}

function resolveFilePath(filePath: string, cwd: string | undefined): string {
  return isAbsolute(filePath) ? filePath : resolve(cwd ?? process.cwd(), filePath);
}

function readBoundedFileText(
  absPath: string,
  label: string,
  maxBytes: number,
  optional: boolean
): string | undefined {
  let fd: number;
  try {
    fd = openSync(absPath, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT') {
      if (optional) return undefined;
      throw new ConfigSourceError(
        label,
        `Required config file not found at "${absPath}".`,
        'CONFIG_FILE_NOT_FOUND',
        { fix: `Create "${label}" or pass { optional: true }.`, cause: err }
      );
    }
    if (code === 'ELOOP') {
      throw new ConfigSourceError(
        label,
        `Refusing to follow symlink at "${absPath}".`,
        'CONFIG_FILE_PARSE_FAILED',
        { fix: `Point "${label}" to a regular file, not a symlink.`, cause: err }
      );
    }
    throw new ConfigSourceError(
      label,
      err instanceof Error ? err.message : 'failed to open config file',
      'CONFIG_FILE_PARSE_FAILED',
      { fix: `Ensure "${label}" is a readable regular file.`, cause: err }
    );
  }

  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) {
      throw new ConfigSourceError(
        label,
        `Path "${absPath}" is not a regular file.`,
        'CONFIG_FILE_PARSE_FAILED',
        { fix: `Point "${label}" to a regular file, not a directory or special device.` }
      );
    }
    if (stat.size > maxBytes) {
      throw new ConfigSourceError(
        label,
        `File size (${String(stat.size)} bytes) exceeds maxBytes (${String(maxBytes)}).`,
        'CONFIG_FILE_PARSE_FAILED',
        { fix: `Keep config file under ${String(maxBytes)} bytes or pass a higher maxBytes option.` }
      );
    }

    const buf = Buffer.allocUnsafe(Math.min(stat.size + 1, maxBytes + 1));
    let total = 0;
    while (total < buf.length) {
      const n = readSync(fd, buf, total, buf.length - total, null);
      if (n === 0) break;
      total += n;
      if (total > maxBytes) {
        throw new ConfigSourceError(
          label,
          `File size exceeds maxBytes (${String(maxBytes)}).`,
          'CONFIG_FILE_PARSE_FAILED',
          { fix: `Keep config file under ${String(maxBytes)} bytes or pass a higher maxBytes option.` }
        );
      }
    }
    return buf.subarray(0, total).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

export function dotenvFile(filePath: string, options: DotenvFileOptions = {}): ConfigSource {
  const absPath = resolveFilePath(filePath, options.cwd);
  const maxBytes = assertPositiveSafeInt(options.maxBytes ?? DEFAULT_MAX_FILE_BYTES, 'maxBytes', filePath);
  const maxKeys =
    options.maxKeys === undefined ? undefined : assertPositiveSafeInt(options.maxKeys, 'maxKeys', filePath);
  const optional = options.optional === true;
  return {
    name: filePath,
    kind: 'file',
    secret: options.secret,
    optional: options.optional,
    load() {
      const text = readBoundedFileText(absPath, filePath, maxBytes, optional);
      if (text === undefined) return Object.create(null) as Record<string, unknown>;
      return parseEnvText(text, {
        maxBytes,
        maxKeys,
        sourceName: filePath,
      });
    },
  };
}

export function jsonFile(filePath: string, options: JsonFileOptions = {}): ConfigSource {
  const absPath = resolveFilePath(filePath, options.cwd);
  const maxBytes = assertPositiveSafeInt(options.maxBytes ?? DEFAULT_MAX_FILE_BYTES, 'maxBytes', filePath);
  const optional = options.optional === true;
  return {
    name: filePath,
    kind: 'file',
    secret: options.secret,
    optional: options.optional,
    load() {
      const text = readBoundedFileText(absPath, filePath, maxBytes, optional);
      if (text === undefined) return Object.create(null) as Record<string, unknown>;
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new ConfigSourceError(
          filePath,
          'invalid JSON syntax',
          'CONFIG_FILE_PARSE_FAILED',
          { fix: `Fix JSON syntax in "${filePath}".` }
        );
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new ConfigSourceError(
          filePath,
          'JSON config file root must be an object.',
          'CONFIG_FILE_PARSE_FAILED',
          { fix: `Ensure "${filePath}" exports a top-level JSON object ({ ... }).` }
        );
      }
      return stripForbiddenKeysDeep(parsed) as Record<string, unknown>;
    },
  };
}

export function envFiles(
  paths?: readonly string[],
  options: EnvFilesOptions = {}
): ConfigSource[] {
  const runtimeEnv = readRuntimeEnvironment();
  const resolvedNodeEnv =
    options.nodeEnv ??
    (typeof runtimeEnv.NODE_ENV === 'string' && runtimeEnv.NODE_ENV.length > 0
      ? runtimeEnv.NODE_ENV
      : 'development');

  if (
    paths === undefined &&
    (!SAFE_NODE_ENV_RE.test(resolvedNodeEnv) || resolvedNodeEnv.includes('..'))
  ) {
    throw new ConfigError(
      `[@nextrush/config/files] Unsafe NODE_ENV "${resolvedNodeEnv}" cannot be used to resolve .env file paths.`,
      'CONFIG_INVALID_SOURCE',
      {
        fix: 'Use an alphanumeric NODE_ENV (e.g. "development", "test", "production") or pass explicit file paths to envFiles([...]).',
      }
    );
  }

  const fileList: readonly string[] =
    paths ??
    (resolvedNodeEnv === 'test'
      ? ['.env', '.env.test']
      : ['.env', `.env.${resolvedNodeEnv}`, '.env.local']);

  const optionalDefault = options.optional ?? paths === undefined;
  const sources: ConfigSource[] = [];

  for (const filePath of fileList) {
    const ext = extname(filePath).toLowerCase();
    if (ext === '.json') {
      sources.push(
        jsonFile(filePath, {
          cwd: options.cwd,
          optional: optionalDefault,
          maxBytes: options.maxBytes,
        })
      );
    } else {
      sources.push(
        dotenvFile(filePath, {
          cwd: options.cwd,
          optional: optionalDefault,
          maxBytes: options.maxBytes,
          maxKeys: options.maxKeys,
        })
      );
    }
  }

  if (options.includeRuntimeEnv !== false) {
    sources.push({
      name: 'runtime-env',
      kind: 'env',
      load: () => readRuntimeEnvironment(),
    });
  }

  return sources;
}
