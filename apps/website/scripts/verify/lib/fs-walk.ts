import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', '.next', '.git', 'coverage']);

export function findFiles(dir: string, extension: string): string[] {
  const out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }

  for (const entry of entries) {
    if (SKIP_DIRS.has(entry)) continue;
    const fullPath = join(dir, entry);
    let info;
    try {
      info = statSync(fullPath);
    } catch {
      continue;
    }
    if (info.isDirectory()) {
      out.push(...findFiles(fullPath, extension));
    } else if (entry.endsWith(extension)) {
      out.push(fullPath);
    }
  }
  return out;
}

export interface MdxDoc {
  absolutePath: string;
  relativePath: string;
  raw: string;
}

export function readMdxDocs(contentRoot: string): MdxDoc[] {
  return findFiles(contentRoot, '.mdx').map((absolutePath) => ({
    absolutePath,
    relativePath: relative(contentRoot, absolutePath),
    raw: readFileSync(absolutePath, 'utf-8'),
  }));
}

export function extractCodeBlocks(
  raw: string,
  languages: readonly string[]
): Array<{ lang: string; code: string; startLine: number }> {
  const blocks: Array<{ lang: string; code: string; startLine: number }> = [];
  const langPattern = languages.join('|');
  const re = new RegExp('```(' + langPattern + ')[^\\n]*\\n([\\s\\S]*?)```', 'g');
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    const startLine = raw.slice(0, match.index).split('\n').length;
    blocks.push({ lang: match[1], code: match[2], startLine });
  }
  return blocks;
}

export function stripCode(raw: string): string {
  return raw.replace(/```[\s\S]*?```/g, '').replace(/`[^`]+`/g, '');
}
