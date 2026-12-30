import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMdxDocs, type MdxDoc } from './lib/fs-walk.js';
import { resolveWorkspacePackages, type PackageEntry } from './lib/package-resolver.js';

export interface ReferenceFinding {
  file: string;
  line: number;
  symbol: string;
  message: string;
}

const SIGNATURE_RE = /^(?:export\s+)?(?:declare\s+)?function\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\(/gm;

function inferPackageName(relativePath: string): string | null {

  const nestedMatch = relativePath.match(/^reference\/([^/]+)\/([^/]+)\.mdx$/);
  const flatMatch = relativePath.match(/^reference\/([^/]+)\.mdx$/);
  if (!nestedMatch && !flatMatch) return null;

  const dirSlug = nestedMatch?.[1] ?? null;
  const fileSlug = nestedMatch ? nestedMatch[2] : flatMatch![1];

  if (fileSlug === 'index') return null;
  if (dirSlug === null && fileSlug === 'packages') return null;

  if (fileSlug === 'nextrush') return 'nextrush';

  if (dirSlug === 'platforms') return `@nextrush/adapter-${fileSlug}`;

  if (dirSlug === 'class' && (fileSlug === 'di' || fileSlug === 'di-container' || fileSlug === 'di-errors')) {
    return '@nextrush/di';
  }

  if (dirSlug === 'class' && fileSlug === 'modules') {
    return '@nextrush/class';
  }

  if (dirSlug === 'class' && (fileSlug === 'decorators' || fileSlug === 'controllers' || fileSlug === 'inspect')) {
    return '@nextrush/class';
  }

  return `@nextrush/${fileSlug}`;
}

function parseExportedNames(entryFile: string): Set<string> {
  const source = readFileSync(entryFile, 'utf-8');
  const names = new Set<string>();

  const braceRe = /export\s+(?:type\s+)?\{([^}]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = braceRe.exec(source)) !== null) {
    for (const part of match[1].split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;

      const asMatch = trimmed.match(/\bas\s+([A-Za-z_$][\w$]*)/);
      const name = asMatch ? asMatch[1] : trimmed.split(/\s+/)[0];
      if (name) names.add(name);
    }
  }

  const directRe = /export\s+(?:async\s+)?(?:function|class|const|let)\s+([A-Za-z_$][\w$]*)/g;
  while ((match = directRe.exec(source)) !== null) {
    names.add(match[1]);
  }

  return names;
}

export function checkReferenceMatch(
  contentRoot: string,
  packagesRoot: string,
  docs: MdxDoc[] = readMdxDocs(contentRoot)
): ReferenceFinding[] {
  const findings: ReferenceFinding[] = [];
  const packages = resolveWorkspacePackages(packagesRoot);
  const byName = new Map<string, PackageEntry>(packages.map((p) => [p.name, p]));
  const subpathsByPackage = new Map<string, PackageEntry[]>();
  for (const entry of packages) {
    const slashIdx = entry.name.startsWith('@')
      ? entry.name.indexOf('/', entry.name.indexOf('/') + 1)
      : entry.name.indexOf('/');
    const baseName = slashIdx === -1 ? entry.name : entry.name.slice(0, slashIdx);
    const list = subpathsByPackage.get(baseName) ?? [];
    list.push(entry);
    subpathsByPackage.set(baseName, list);
  }
  const exportCache = new Map<string, Set<string>>();

  for (const doc of docs) {
    if (!doc.relativePath.startsWith('reference/')) continue;

    const packageName = inferPackageName(doc.relativePath);
    if (!packageName) continue;

    const pkg = byName.get(packageName);
    const fallbackEntries = subpathsByPackage.get(packageName) ?? [];
    if (!pkg && fallbackEntries.length === 0) {
      findings.push({
        file: doc.relativePath,
        line: 1,
        symbol: packageName,
        message: `Could not resolve workspace package "${packageName}" for this reference page — skipped signature checks`,
      });
      continue;
    }

    const cacheKey = packageName;
    if (!exportCache.has(cacheKey)) {
      if (pkg) {
        exportCache.set(cacheKey, parseExportedNames(pkg.entryFile));
      } else {
        const union = new Set<string>();
        for (const sub of fallbackEntries) {
          for (const name of parseExportedNames(sub.entryFile)) union.add(name);
        }
        exportCache.set(cacheKey, union);
      }
    }
    const exported = exportCache.get(cacheKey)!;

    const re = new RegExp(SIGNATURE_RE);
    let match: RegExpExecArray | null;
    while ((match = re.exec(doc.raw)) !== null) {
      const symbol = match[1];
      if (!exported.has(symbol)) {
        const line = doc.raw.slice(0, match.index).split('\n').length;
        findings.push({
          file: doc.relativePath,
          line,
          symbol,
          message: `Signature documents "${symbol}()" but it is not exported from ${packageName}'s entry exports`,
        });
      }
    }
  }

  return findings;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const contentRoot = join(__dirname, '../../content/docs');
  const packagesRoot = join(__dirname, '../../../../packages');

  const findings = checkReferenceMatch(contentRoot, packagesRoot);
  for (const f of findings) {
    console.log(`${f.file}:${f.line} — ${f.message}`);
  }
  console.log(`\n${findings.length} reference-match finding(s).`);
  process.exit(findings.length > 0 ? 1 : 0);
}
