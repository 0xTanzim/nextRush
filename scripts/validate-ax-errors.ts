/// <reference types="node" />

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type AxErrorViolationKind = 'BARE_THROW' | 'EMPTY_CATCH' | 'UNSAFE_STRING_ERR';

export interface AxErrorViolation {
  readonly file: string;
  readonly line: number;
  readonly kind: AxErrorViolationKind;
  readonly snippet: string;
}

const BARE_THROW_RE =
  /\bthrow\s+new\s+(?:Error|TypeError|RangeError|SyntaxError|URIError|ReferenceError|EvalError)\s*\(/;
const EMPTY_CATCH_RE = /\bcatch\s*(?:\([^)]*\))?\s*\{(?:\s|\/\/[^\n]*\n|\/\*(?:[^*]|\*(?!\/))*\*\/)*\}/g;
const UNSAFE_STRING_ERR_RE = /\bString\(\s*(?:err|error|e|cause|reason|thrown|ex)\s*\)/;
const ALLOW_WEB_SPEC_RE = /\/\/\s*ax-allow:\s*web-spec\b/;
const PRIMITIVE_GUARD_RE = /\btypeof\s+(?:err|error|e|cause|reason|thrown|ex)\s*[!=]==/;
const SKIPPED_DIRS = new Set(['node_modules', 'dist', '__tests__', 'coverage', '.turbo', 'conformance']);

function hasWebSpecAllowance(lines: readonly string[], lineIndex: number): boolean {
  const current = lines[lineIndex] ?? '';
  const previous = lineIndex > 0 ? (lines[lineIndex - 1] ?? '') : '';
  return ALLOW_WEB_SPEC_RE.test(current) || ALLOW_WEB_SPEC_RE.test(previous);
}

export function scanSourceForAxErrors(source: string, file: string): AxErrorViolation[] {
  const violations: AxErrorViolation[] = [];
  const lines = source.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;

    if (BARE_THROW_RE.test(line) && !hasWebSpecAllowance(lines, i)) {
      violations.push({
        file,
        line: i + 1,
        kind: 'BARE_THROW',
        snippet: trimmed.slice(0, 120),
      });
    }

    if (UNSAFE_STRING_ERR_RE.test(line) && !PRIMITIVE_GUARD_RE.test(line)) {
      violations.push({
        file,
        line: i + 1,
        kind: 'UNSAFE_STRING_ERR',
        snippet: trimmed.slice(0, 120),
      });
    }
  }

  for (const match of source.matchAll(EMPTY_CATCH_RE)) {
    const offset = match.index;
    const lineNo = source.slice(0, offset).split('\n').length;
    violations.push({
      file,
      line: lineNo,
      kind: 'EMPTY_CATCH',
      snippet: match[0].replace(/\s+/g, ' ').slice(0, 120),
    });
  }

  return violations;
}

function collectPackageSourceFiles(packagesDir: string): string[] {
  const files: string[] = [];
  if (!existsSync(packagesDir)) return files;

  const walk = (dir: string, inSrc: boolean): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SKIPPED_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, inSrc || entry.name === 'src');
      } else if (
        inSrc &&
        entry.isFile() &&
        entry.name.endsWith('.ts') &&
        !entry.name.endsWith('.test.ts') &&
        !entry.name.endsWith('.spec.ts') &&
        !entry.name.endsWith('.d.ts')
      ) {
        files.push(full);
      }
    }
  };

  walk(packagesDir, false);
  return files.sort();
}

export function validateAxErrors(repoRoot: string): {
  readonly filesScanned: number;
  readonly violations: readonly AxErrorViolation[];
} {
  const packagesDir = path.join(repoRoot, 'packages');
  const files = collectPackageSourceFiles(packagesDir);
  const violations: AxErrorViolation[] = [];

  for (const absFile of files) {
    const rel = path.relative(repoRoot, absFile).split(path.sep).join('/');
    const source = readFileSync(absFile, 'utf8');
    violations.push(...scanSourceForAxErrors(source, rel));
  }

  return { filesScanned: files.length, violations };
}

function main(): void {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, '..');
  const { filesScanned, violations } = validateAxErrors(repoRoot);

  if (violations.length > 0) {
    console.error(`❌ AX error guardrail failed: ${String(violations.length)} violation(s) across ${String(filesScanned)} files:`);
    for (const v of violations) {
      console.error(`  [${v.kind}] ${v.file}:${String(v.line)} — ${v.snippet}`);
    }
    process.exit(1);
  }

  console.log(`✅ AX error guardrail passed (${String(filesScanned)} source files scanned, 0 violations)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
