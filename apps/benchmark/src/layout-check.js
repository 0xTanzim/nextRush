import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const RESOLUTIONS = ['', '.ts', '.js', '.mjs', '/index.js', '/index.ts'];
const SOURCE = /\.(js|mjs|cjs|ts)$/;
const SPECIFIER = /\b(?:from\s*|import\s*\(\s*|import\s+)(['"])(\.{1,2}\/[^'"]*)\1/g;

function listSources(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) listSources(path, files);
    else if (SOURCE.test(entry)) files.push(path);
  }
  return files;
}

export function findBrokenRelativeImports(roots) {
  const broken = [];
  for (const file of roots.flatMap((root) => listSources(root))) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(SPECIFIER)) {
      const target = resolve(dirname(file), match[2]);
      if (!RESOLUTIONS.some((suffix) => existsSync(target + suffix))) broken.push({ file, specifier: match[2] });
    }
  }
  return broken;
}

findBrokenRelativeImports.scanned = (roots) => roots.flatMap((root) => listSources(root)).length;
