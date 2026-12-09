import type { StatsLike } from './static.types';
import { generateETag, getMimeType } from './utils';

export interface CachedFileMetadata {
  readonly mimeType: string;
  readonly etag: string;
  readonly lastModifiedString: string;
}

interface CacheEntry extends CachedFileMetadata {
  readonly size: number;
  readonly mtimeMs: number;
}

const MAX_ENTRIES = 1000;

const cache = new Map<string, CacheEntry>();
let lastKey: string | undefined;
let lastEntry: CacheEntry | undefined;

export function getCachedFileMetadata(absolutePath: string, stat: StatsLike): CachedFileMetadata {
  const mtimeMs = stat.mtime.getTime();
  if (absolutePath === lastKey && lastEntry !== undefined && lastEntry.size === stat.size && lastEntry.mtimeMs === mtimeMs) {
    return lastEntry;
  }

  const existing = cache.get(absolutePath);
  if (existing !== undefined && existing.size === stat.size && existing.mtimeMs === mtimeMs) {
    if (cache.size >= MAX_ENTRIES) {
      cache.delete(absolutePath);
      cache.set(absolutePath, existing);
    }
    lastKey = absolutePath;
    lastEntry = existing;
    return existing;
  }

  const entry: CacheEntry = {
    mimeType: getMimeType(absolutePath),
    etag: generateETag(stat),
    lastModifiedString: stat.mtime.toUTCString(),
    size: stat.size,
    mtimeMs,
  };

  cache.set(absolutePath, entry);
  if (cache.size > MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
      if (oldestKey === lastKey) {
        lastKey = undefined;
        lastEntry = undefined;
      }
    }
  }
  lastKey = absolutePath;
  lastEntry = entry;

  return entry;
}

export function __resetMetadataCacheForTests(): void {
  cache.clear();
  lastKey = undefined;
  lastEntry = undefined;
}
