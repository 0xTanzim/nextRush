import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface FenceEntry {
  readonly id: string;
  readonly file: string;
  readonly symbols: readonly string[];
  readonly invariant: string;
  readonly forbidden?: readonly string[];
}

interface FenceManifest {
  readonly fences: readonly FenceEntry[];
}

interface FenceSourceReader {
  read(path: string): string;
}

function canStartRegex(out: readonly string[]): boolean {
  let j = out.length - 1;
  while (j >= 0 && (out[j] === ' ' || out[j] === '\t' || out[j] === '\n' || out[j] === '\r')) j--;
  if (j < 0) return true;
  const prev = out[j]!;
  if ('([{},;:!=&|?~^+-*%<>'.includes(prev)) return true;
  let end = j + 1;
  while (j >= 0 && /[A-Za-z0-9_$]/.test(out[j]!)) j--;
  const word = out.slice(j + 1, end).join('');
  return (
    word === 'return' ||
    word === 'case' ||
    word === 'throw' ||
    word === 'in' ||
    word === 'of' ||
    word === 'typeof' ||
    word === 'void' ||
    word === 'delete'
  );
}

function stripNonCode(source: string): string {
  const out: string[] = [];
  let i = 0;
  const len = source.length;
  while (i < len) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      out.push(' ');
      i += 2;
      while (i < len && source[i] !== '\n' && source[i] !== '\r') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      out.push(' ');
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (ch === '/' && canStartRegex(out)) {
      out.push(' ');
      i++;
      let inClass = false;
      while (i < len && (inClass || source[i] !== '/') && source[i] !== '\n' && source[i] !== '\r') {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === '[') inClass = true;
        else if (source[i] === ']') inClass = false;
        i++;
      }
      if (i < len && source[i] === '/') {
        i++;
        while (i < len && /[a-z]/i.test(source[i]!)) i++;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out.push(' ');
      i++;
      while (i < len && source[i] !== quote) {
        if (source[i] === '\\') i += 2;
        else i++;
      }
      i++;
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join('');
}

function extractSymbolSpans(code: string, symbol: string): string[] {
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const declRe = new RegExp(
    `(?:export\\s+(?:default\\s+)?)?(?:async\\s+)?function\\s+${escaped}\\b[^{]*\\{|(?:^|[;{}\\n])\\s*(?:public\\s+|private\\s+|protected\\s+|static\\s+|async\\s+)*${escaped}\\s*\\([^)]*\\)\\s*(?::[^{}]+)?\\{`,
    'g',
  );
  const spans: string[] = [];
  for (const match of code.matchAll(declRe)) {
    const openIdx = match.index + match[0].length - 1;
    let depth = 0;
    for (let i = openIdx; i < code.length; i++) {
      const ch = code[i];
      if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) {
        spans.push(code.slice(openIdx, i + 1));
        break;
      }
    }
  }
  return spans;
}

export function findFenceViolations(
  manifest: FenceManifest,
  root: string,
  reader: FenceSourceReader = { read: (file) => readFileSync(file, 'utf8') },
): string[] {
  const violations: string[] = [];
  for (const fence of manifest.fences) {
    let source: string;
    try {
      source = reader.read(resolve(root, fence.file));
    } catch {
      violations.push(`${fence.id}: fenced file is missing: ${fence.file}`);
      continue;
    }
    const code = stripNonCode(source);
    for (const symbol of fence.symbols) {
      const escaped = symbol.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&');
      const declaration = new RegExp(
        `(?:export\\s+(?:default\\s+)?)?(?:async\\s+)?function\\s+${escaped}\\b|(?:^|[;{}\\n])\\s*(?:public\\s+|private\\s+|protected\\s+|static\\s+|async\\s+)*${escaped}\\s*\\([^)]*\\)\\s*(?::[^{}]+)?\\{`,
      );
      if (!declaration.test(code)) {
        violations.push(`${fence.id}: symbol "${symbol}" not found in ${fence.file}`);
        continue;
      }
      if (fence.forbidden !== undefined && fence.forbidden.length > 0) {
        const spans = extractSymbolSpans(code, symbol);
        for (const token of fence.forbidden) {
          if (spans.some((body) => body.includes(token))) {
            violations.push(
              `${fence.id}: forbidden token "${token}" inside ${symbol} (${fence.file})`,
            );
          }
        }
      }
    }
  }
  return violations;
}

export function findFenceViolationsFromRepo(root: string): string[] {
  const manifest = JSON.parse(readFileSync(resolve(root, 'apps/benchmark/suites/dev-check/hot-path-fences.json'), 'utf8')) as FenceManifest;
  return findFenceViolations(manifest, root);
}

function main(): void {
  const manifestPath = process.argv[2] ?? 'apps/benchmark/suites/dev-check/hot-path-fences.json';
  const manifest = JSON.parse(readFileSync(resolve(manifestPath), 'utf8')) as FenceManifest;
  const violations = findFenceViolations(manifest, process.cwd());
  if (violations.length > 0) {
    console.error('Hot-path fence violations:');
    for (const v of violations) console.error(`- ${v}`);
    process.exit(1);
  }
  console.log(`Hot-path fences OK (${manifest.fences.length} fences).`);
}

if (import.meta.main) {
  main();
}
