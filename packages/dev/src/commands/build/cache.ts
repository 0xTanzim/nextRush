export function hashString(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = (n: number): string => (n >>> 0).toString(16).padStart(8, '0');
  return hex(h2) + hex(h1);
}

export interface CacheEntry {
  sourceHash: string;
  outputExists: boolean;
  timestamp: number;
}

export interface BuildCache {
  version: 1;
  optionsHash: string;
  entries: Record<string, CacheEntry>;
}

export function hashSourceAndOptions(
  sourceContent: string,
  options: { target: string; decoratorMetadata: boolean; sourcemap: boolean; minify: boolean; diStaticInject?: number }
): string {
  return hashString(`${sourceContent}|${JSON.stringify(options)}`);
}

export async function loadCache(cacheFile: string): Promise<BuildCache | null> {
  try {
    const fs = await import(/* @vite-ignore */ 'node:fs/promises');
    const content = await fs.readFile(cacheFile, 'utf-8');
    return JSON.parse(content) as BuildCache;
  } catch {
    return null;
  }
}

export async function saveCache(cacheFile: string, cache: BuildCache): Promise<void> {
  const fs = await import(/* @vite-ignore */ 'node:fs/promises');
  const content = JSON.stringify(cache, null, 2);

  const suffix = `${String(Date.now())}.${Math.random().toString(36).slice(2, 10)}`;
  const tempPath = `${cacheFile}.${suffix}.tmp`;

  try {
    await fs.writeFile(tempPath, content, 'utf-8');
    await fs.rename(tempPath, cacheFile);
  } catch {
    try {
      await fs.unlink(tempPath);
    } catch {
      void 0;
    }
  }
}

export function isCached(
  cache: BuildCache,
  filePath: string,
  sourceHash: string,
  optionsHash: string
): boolean {
  if (cache.optionsHash !== optionsHash) {
    return false;
  }

  const entry = cache.entries[filePath];
  if (!entry) {
    return false;
  }

  if (entry.sourceHash !== sourceHash) {
    return false;
  }

  if (!entry.outputExists) {
    return false;
  }

  return true;
}

export function updateCacheEntry(
  cache: BuildCache,
  filePath: string,
  sourceHash: string,
  outputExists: boolean
): void {
  cache.entries[filePath] = {
    sourceHash,
    outputExists,
    timestamp: Date.now(),
  };
}

export function createEmptyCache(optionsHash: string): BuildCache {
  return {
    version: 1,
    optionsHash,
    entries: {},
  };
}
