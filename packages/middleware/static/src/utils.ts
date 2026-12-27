import type { Context } from '@nextrush/types';
import { promises as fsp } from 'node:fs';
import { extname, normalize, relative, resolve, sep } from 'node:path';
import type { RangeResult, StatsLike } from './static.types';

const MAX_RANGE_VALUE = Number.MAX_SAFE_INTEGER;

export function stripPrefix(pathname: string, prefix: string): string {
  if (!prefix) return pathname;
  if (pathname === prefix) return '/';
  if (pathname.startsWith(prefix + '/')) return pathname.slice(prefix.length);
  if (pathname.startsWith(prefix)) return pathname.slice(prefix.length) || '/';
  return pathname;
}

export function safeJoin(root: string, urlPath: string): string | null {
  if (urlPath.includes('\0')) {
    return null;
  }

  const cleaned = normalize(urlPath).replace(/^[\\/]+/, '');

  if (cleaned.startsWith('..') || cleaned.includes(`..${sep}`)) {
    return null;
  }

  const resolvedRoot = resolve(root);
  const abs = resolve(resolvedRoot, cleaned);
  const rootPrefix = resolvedRoot.endsWith(sep) ? resolvedRoot : `${resolvedRoot}${sep}`;

  if (abs !== resolvedRoot && !abs.startsWith(rootPrefix)) {
    return null;
  }

  return abs;
}

export async function statSafe(
  path: string,
  followSymlinks = false,
  root?: string
): Promise<StatsLike | null> {
  try {
    if (root !== undefined) {
      let realRoot: string;
      let realPath: string;
      try {
        realRoot = await fsp.realpath(root);
        realPath = await fsp.realpath(path);
      } catch {
        return null;
      }
      const realRootPrefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
      if (realPath !== realRoot && !realPath.startsWith(realRootPrefix)) {
        return null;
      }
    }

    const lstats = await fsp.lstat(path);

    if (lstats.isSymbolicLink()) {
      if (!followSymlinks) {
        return null;
      }

      if (!root) {
        return null;
      }

      const s = await fsp.stat(path);
      return {
        size: s.size,
        mtime: s.mtime,
        ino: s.ino,
        dev: s.dev,
        isFile: () => s.isFile(),
        isDirectory: () => s.isDirectory(),
      };
    }

    return {
      size: lstats.size,
      mtime: lstats.mtime,
      ino: lstats.ino,
      dev: lstats.dev,
      isFile: () => lstats.isFile(),
      isDirectory: () => lstats.isDirectory(),
    };
  } catch {
    return null;
  }
}

export function generateETag(stat: StatsLike): string {
  const base = `${String(stat.size)}-${String(stat.mtime.getTime())}`;
  let hash = 2166136261;

  for (let i = 0; i < base.length; i++) {
    hash ^= base.charCodeAt(i);
    hash = (hash * 16777619) >>> 0;
  }

  return `W/"${hash.toString(16)}"`;
}

export function isFresh(ctx: Context, stat: StatsLike, etag: string): boolean {
  const ifNoneMatch = ctx.headers['if-none-match'];
  const ifModifiedSince = ctx.headers['if-modified-since'];

  if (typeof ifNoneMatch === 'string') {
    const tags = ifNoneMatch.split(',').map((t) => t.trim());
    if (tags.includes(etag) || tags.includes('*')) {
      return true;
    }
  }

  if (typeof ifModifiedSince === 'string') {
    const since = Date.parse(ifModifiedSince);
    if (!Number.isNaN(since) && stat.mtime.getTime() <= since) {
      return true;
    }
  }

  return false;
}

export function shouldIgnoreRange(rangeHeader: string): boolean {
  if (!rangeHeader.startsWith('bytes=')) {
    return true;
  }
  return rangeHeader.slice(6).includes(',');
}

export function isIfRangeSatisfied(ctx: Context, stat: StatsLike, etag: string): boolean {
  const ifRange = ctx.headers['if-range'];
  if (typeof ifRange !== 'string') {
    return true;
  }
  const trimmed = ifRange.trim();
  if (trimmed === '') {
    return true;
  }
  if (trimmed.startsWith('"') || trimmed.startsWith('W/"')) {
    if (trimmed.startsWith('W/') || etag === '' || etag.startsWith('W/')) {
      return false;
    }
    return trimmed === etag;
  }
  const since = Date.parse(trimmed);
  if (Number.isNaN(since)) {
    return false;
  }
  const mtimeSecMs = Math.floor(stat.mtime.getTime() / 1000) * 1000;
  return mtimeSecMs === since;
}

export function parseRange(
  rangeHeader: string,
  size: number
): RangeResult | null {
  if (!rangeHeader.startsWith('bytes=')) {
    return null;
  }

  const spec = rangeHeader.slice(6);
  const ranges = spec.split(',');

  if (ranges.length !== 1) {
    return null;
  }

  const rangePart = ranges[0]?.trim();
  if (!rangePart) {
    return null;
  }

  const match = /^(\d*)-(\d*)$/.exec(rangePart);
  if (!match) return null;
  const startStr = match[1] ?? '';
  const endStr = match[2] ?? '';

  let start: number;
  let end: number;

  if (startStr === '') {
    const suffix = /^\d+$/.test(endStr) ? Number(endStr) : NaN;
    if (Number.isNaN(suffix) || suffix <= 0 || suffix > MAX_RANGE_VALUE) {
      return null;
    }
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = /^\d+$/.test(startStr) ? Number(startStr) : NaN;
    if (Number.isNaN(start) || start < 0 || start > MAX_RANGE_VALUE) {
      return null;
    }

    if (endStr === '') {
      end = size - 1;
    } else {
      end = /^\d+$/.test(endStr) ? Number(endStr) : NaN;
      if (Number.isNaN(end) || end > MAX_RANGE_VALUE) {
        return null;
      }
    }
  }

  if (start > end || start >= size) {
    return null;
  }

  if (end >= size) {
    end = size - 1;
  }

  return { start, end };
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'text/xml; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.ts': 'application/typescript; charset=utf-8',
  '.tsx': 'application/typescript; charset=utf-8',
  '.jsx': 'application/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.tiff': 'image/tiff',
  '.tif': 'image/tiff',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.mkv': 'video/x-matroska',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx':
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx':
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx':
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.zip': 'application/zip',
  '.tar': 'application/x-tar',
  '.gz': 'application/gzip',
  '.rar': 'application/vnd.rar',
  '.7z': 'application/x-7z-compressed',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.toml': 'text/toml; charset=utf-8',
};

export function getMimeType(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

const SCRIPT_CAPABLE_EXTENSIONS = new Set(['.svg', '.html', '.htm', '.xhtml']);

export function isScriptCapable(filePath: string): boolean {
  return SCRIPT_CAPABLE_EXTENSIONS.has(extname(filePath).toLowerCase());
}

export function isDotfile(filePath: string): boolean {
  const parts = filePath.split(sep);
  return parts.some((part) => part.startsWith('.') && part !== '.' && part !== '..');
}

export function isDotfileWithin(root: string, filePath: string): boolean {
  return isDotfile(relative(root, filePath));
}

export function normalizePrefix(prefix: string | undefined): string {
  if (!prefix || prefix === '/') return '';
  return prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
}
