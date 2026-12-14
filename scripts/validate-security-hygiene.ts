import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

export interface SecurityHygieneViolation {
  readonly rule: 'no-unix-which' | 'verify-private-dir-mode' | 'no-shared-tmpdir-write';
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs']);
const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', '.git', 'coverage', '.playbook', '.playbook-work']);

function isTestPath(relPath: string): boolean {
  return (
    relPath.includes('/__tests__/') ||
    relPath.startsWith('__tests__/') ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(relPath)
  );
}

function walkSourceFiles(root: string, relBase: string, out: string[]): void {
  const dir = join(root, relBase);
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      walkSourceFiles(root, rel, out);
      continue;
    }
    const dot = entry.name.lastIndexOf('.');
    if (dot === -1 || !SOURCE_EXTENSIONS.has(entry.name.slice(dot))) continue;
    if (isTestPath(rel)) continue;
    out.push(rel);
  }
}

export function findSecurityHygieneViolations(root: string): SecurityHygieneViolation[] {
  const files: string[] = [];
  walkSourceFiles(root, 'packages', files);
  walkSourceFiles(root, 'scripts', files);

  const violations: SecurityHygieneViolation[] = [];
  const unixWhichRe = /\b(?:spawnSync|execFileSync|spawn|execFile|execSync|exec)\(\s*['"]which(?:\s|['"])/;
  const mkdir700Re = /\bmkdirSync\([^;]*\b0o700\b/;
  const tmpdirDirectWriteRe = /\bwriteFile(?:Sync)?\(\s*join\(\s*(?:os\.)?tmpdir\(\)/;

  for (const relFile of files) {
    const absPath = join(root, relFile);
    const content = readFileSync(absPath, 'utf8');
    const lines = content.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const lineNo = i + 1;

      if (unixWhichRe.test(line)) {
        violations.push({
          rule: 'no-unix-which',
          file: relFile,
          line: lineNo,
          detail: 'Use Bun.which() or cross-platform binary probe instead of Unix-only "which".',
        });
      }

      if (mkdir700Re.test(line)) {
        const windowStart = Math.max(0, i - 4);
        const windowEnd = Math.min(lines.length, i + 20);
        const snippet = lines.slice(windowStart, windowEnd).join('\n');
        const hasGuard =
          (/\blstatSync\b/.test(snippet) && /\b0o0[27]7\b/.test(snippet) && /\bchmodSync\b/.test(snippet)) ||
          /\bensureSafe[A-Z]\w*\b/.test(snippet);
        if (!hasGuard) {
          violations.push({
            rule: 'verify-private-dir-mode',
            file: relFile,
            line: lineNo,
            detail: 'mkdirSync(..., 0o700) does not tighten pre-existing directory permissions; verify with lstatSync + 0o077/0o022 + chmodSync or use mkdtempSync.',
          });
        }
      }

      if (tmpdirDirectWriteRe.test(line)) {
        violations.push({
          rule: 'no-shared-tmpdir-write',
          file: relFile,
          line: lineNo,
          detail: 'Create an isolated directory with mkdtempSync(join(tmpdir(), ...)) before writing files in tmpdir().',
        });
      }
    }
  }

  return violations.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

function main(): void {
  const root = resolve(import.meta.dir, '..');
  const violations = findSecurityHygieneViolations(root);
  if (violations.length > 0) {
    console.error(`Security hygiene violations (${violations.length}):`);
    for (const v of violations) {
      console.error(`- [${v.rule}] ${relative(root, join(root, v.file))}:${v.line} — ${v.detail}`);
    }
    process.exit(1);
  }
  console.log('Security hygiene checks passed (0 violations).');
}

if (import.meta.main) {
  main();
}
