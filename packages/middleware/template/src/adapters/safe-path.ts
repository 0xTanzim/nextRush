import { realpath } from 'node:fs/promises';
import { extname, normalize, resolve, sep } from 'node:path';

import { TemplateError } from '../errors';

export const MAX_ADAPTER_CACHE_SIZE = 512;

function hasDotDotSegment(value: string): boolean {
  for (const segment of value.split(/[\\/]/)) {
    if (segment === '..') return true;
  }
  return false;
}

function hasTraversalSegment(value: string): boolean {
  if (hasDotDotSegment(value)) return true;
  if (value.includes('%')) {
    let decoded = value;
    for (let pass = 0; pass < 3; pass++) {
      try {
        const next = decodeURIComponent(decoded);
        if (next === decoded) break;
        decoded = next;
      } catch {
        break;
      }
      if (hasDotDotSegment(decoded)) return true;
    }
  }
  return false;
}

export function resolveSafeTemplatePath(root: string, ext: string, filename: string): string {
  const normalizedFilename = normalize(filename);

  if (hasTraversalSegment(filename) || hasTraversalSegment(normalizedFilename)) {
    throw new TemplateError(
      'TEMPLATE_PATH_TRAVERSAL',
      `Path traversal detected: "${filename}" contains ".." segments`,
      400
    );
  }

  const hasExt = extname(normalizedFilename).length > 0;
  const fullFilename = hasExt ? normalizedFilename : `${normalizedFilename}${ext}`;
  const resolvedRoot = resolve(root);
  const resolvedPath = resolve(resolvedRoot, fullFilename);
  const normalizedRoot = resolvedRoot.endsWith(sep) ? resolvedRoot : `${resolvedRoot}${sep}`;

  if (!resolvedPath.startsWith(normalizedRoot) && resolvedPath !== resolvedRoot) {
    throw new TemplateError(
      'TEMPLATE_PATH_TRAVERSAL',
      `Path traversal detected: "${filename}" resolves outside the views directory`,
      400
    );
  }

  return resolvedPath;
}

export async function assertRealTemplatePath(
  root: string,
  filepath: string,
  filename: string
): Promise<string> {
  const [realRoot, realTarget] = await Promise.all([realpath(root), realpath(filepath)]);
  const realRootPrefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
  if (realTarget !== realRoot && !realTarget.startsWith(realRootPrefix)) {
    throw new TemplateError(
      'TEMPLATE_PATH_TRAVERSAL',
      `Path traversal detected: "${filename}" resolves outside the views directory`,
      400
    );
  }
  return realTarget;
}

export function setBoundedTemplateCache<K, V>(
  cache: Map<K, V>,
  key: K,
  value: V,
  maxSize = MAX_ADAPTER_CACHE_SIZE
): void {
  if (maxSize <= 0) return;
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= maxSize) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}
