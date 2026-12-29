import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

export interface SecurityHygieneViolation {
  readonly rule:
    | 'no-unix-which'
    | 'verify-private-dir-mode'
    | 'no-shared-tmpdir-write'
    | 'no-shared-tmpdir-cache-env'
    | 'no-bun-deflate-sync'
    | 'no-unbounded-request-arraybuffer'
    | 'no-raw-ctx-headers-get'
    | 'no-disk-write-without-nofollow';
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs']);
const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', '.git', 'coverage', '.playbook', '.playbook-work']);
const REGEX_ALLOWED_WORDS = new Set([
  'return',
  'typeof',
  'case',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'else',
  'do',
  'yield',
  'await',
  'instanceof',
]);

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

function stripComments(content: string, blankLiterals: boolean): string {
  const out = content.split('');
  const blank = (index: number): void => {
    if (out[index] !== '\n') out[index] = ' ';
  };
  type Frame = { readonly kind: 'code' | 'template'; readonly expr: boolean; depth: number };
  const stack: Frame[] = [{ kind: 'code', expr: false, depth: 0 }];
  let prevSignificant = '';
  let prevWord = '';
  let curWord = '';
  const flushWord = (): void => {
    if (curWord) {
      prevWord = curWord;
      curWord = '';
    }
  };
  let i = 0;
  while (i < content.length) {
    const frame = stack[stack.length - 1]!;
    const ch = content[i]!;
    if (frame.kind === 'template') {
      if (ch === '\\') {
        if (blankLiterals) {
          blank(i);
          if (i + 1 < content.length) blank(i + 1);
        }
        i += 2;
        continue;
      }
      if (ch === '`') {
        stack.pop();
        prevSignificant = '`';
        prevWord = '';
        i += 1;
        continue;
      }
      if (ch === '$' && content[i + 1] === '{') {
        stack.push({ kind: 'code', expr: true, depth: 0 });
        i += 2;
        continue;
      }
      if (blankLiterals) blank(i);
      i += 1;
      continue;
    }
    if (ch === '/' && content[i + 1] === '/') {
      flushWord();
      while (i < content.length && content[i] !== '\n') {
        blank(i);
        i += 1;
      }
      continue;
    }
    if (ch === '/' && content[i + 1] === '*') {
      flushWord();
      blank(i);
      blank(i + 1);
      i += 2;
      while (i < content.length && !(content[i] === '*' && content[i + 1] === '/')) {
        blank(i);
        i += 1;
      }
      if (i < content.length) {
        blank(i);
        blank(i + 1);
        i += 2;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      flushWord();
      const quote = ch;
      i += 1;
      while (i < content.length && content[i] !== quote && content[i] !== '\n') {
        if (blankLiterals) blank(i);
        if (content[i] === '\\') {
          if (blankLiterals && i + 1 < content.length) blank(i + 1);
          i += 1;
        }
        i += 1;
      }
      if (content[i] === quote) i += 1;
      prevSignificant = quote;
      prevWord = '';
      continue;
    }
    if (ch === '`') {
      flushWord();
      stack.push({ kind: 'template', expr: false, depth: 0 });
      i += 1;
      continue;
    }
    if (
      ch === '/' &&
      (REGEX_ALLOWED_WORDS.has(prevWord) ||
        (prevWord === '' && !/[\w$)\]}'"`]/.test(prevSignificant)))
    ) {
      flushWord();
      i += 1;
      let inClass = false;
      while (i < content.length && content[i] !== '\n') {
        const rc = content[i]!;
        if (rc === '\\') {
          if (blankLiterals) {
            blank(i);
            if (i + 1 < content.length) blank(i + 1);
          }
          i += 2;
          continue;
        }
        if (rc === '[') inClass = true;
        else if (rc === ']') inClass = false;
        else if (rc === '/' && !inClass) {
          i += 1;
          break;
        }
        if (blankLiterals) blank(i);
        i += 1;
      }
      while (i < content.length && /[a-z]/i.test(content[i]!)) i += 1;
      prevSignificant = '/';
      prevWord = '';
      continue;
    }
    if (/[A-Za-z0-9_$]/.test(ch)) {
      curWord += ch;
      prevSignificant = ch;
      i += 1;
      continue;
    }
    flushWord();
    if (frame.expr && ch === '{') frame.depth += 1;
    if (frame.expr && ch === '}') {
      if (frame.depth === 0) {
        stack.pop();
        i += 1;
        continue;
      }
      frame.depth -= 1;
    }
    if (!/\s/.test(ch)) {
      prevSignificant = ch;
      prevWord = '';
    }
    i += 1;
  }
  return out.join('');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function lineStartsOf(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function lineAt(starts: readonly number[], index: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    if (starts[mid]! <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

function matchingParenEnd(text: string, openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < text.length; i++) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return text.length;
}

export function findSecurityHygieneViolations(root: string): SecurityHygieneViolation[] {
  const files: string[] = [];
  walkSourceFiles(root, 'packages', files);
  walkSourceFiles(root, 'scripts', files);

  const violations: SecurityHygieneViolation[] = [];
  const unixWhichRe = /\b(?:spawnSync|execFileSync|spawn|execFile|execSync|exec)\(\s*['"`](?:\/usr\/bin\/|\/bin\/)?which(?:\s|['"`])/g;
  const mkdirCallRe = /\bmkdir(?:Sync)?\s*\(/g;
  const tmpdirValueAliasRe = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:os\.)?tmpdir\s*\(\s*\)/g;
  const tmpdirFnAliasRe =
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:os\.)?tmpdir\s*;/g;
  const tmpdirDestructuredRe = /\{\s*tmpdir\s*(?::\s*([A-Za-z_$][\w$]*))?\s*\}\s*=\s*os\b/g;

  for (const relFile of files) {
    const absPath = join(root, relFile);
    const content = readFileSync(absPath, 'utf8');
    const text = stripComments(content, false);
    const code = stripComments(content, true);
    const starts = lineStartsOf(code);
    const codeLines = code.split('\n');

    for (const match of text.matchAll(unixWhichRe)) {
      violations.push({
        rule: 'no-unix-which',
        file: relFile,
        line: lineAt(starts, match.index),
        detail: 'Use Bun.which() or cross-platform binary probe instead of Unix-only "which".',
      });
    }

    for (const match of code.matchAll(mkdirCallRe)) {
      const openIndex = match.index + match[0].length - 1;
      const callText = code.slice(match.index, matchingParenEnd(code, openIndex));
      if (!/\b0o700\b/.test(callText)) continue;
      const lineNo = lineAt(starts, match.index);
      const windowStart = Math.max(0, lineNo - 1 - 4);
      const windowEnd = Math.min(codeLines.length, lineNo - 1 + 20);
      const snippet = codeLines.slice(windowStart, windowEnd).join('\n');
      const hasGuard =
        (/\blstatSync\b/.test(snippet) && /\b0o0[27]7\b/.test(snippet) && /\bchmodSync\b/.test(snippet)) ||
        /\bensureSafe[A-Z]\w*\b/.test(snippet);
      if (!hasGuard) {
        violations.push({
          rule: 'verify-private-dir-mode',
          file: relFile,
          line: lineNo,
          detail:
            'mkdir with mode 0o700 does not tighten pre-existing directory permissions; verify with lstatSync + 0o077/0o022 + chmodSync or use mkdtempSync.',
        });
      }
    }

    const valueAliases: string[] = [];
    for (const match of code.matchAll(tmpdirValueAliasRe)) valueAliases.push(escapeRegExp(match[1]!));
    const fnAliases: string[] = [];
    for (const match of code.matchAll(tmpdirFnAliasRe)) fnAliases.push(escapeRegExp(match[1]!));
    for (const match of code.matchAll(tmpdirDestructuredRe)) {
      fnAliases.push(escapeRegExp(match[1] ?? 'tmpdir'));
    }
    const tmpdirSources = ['(?:os\\.)?tmpdir\\s*\\(\\s*\\)', ...fnAliases.map((a) => `${a}\\s*\\(\\s*\\)`)];
    const tmpdirWriteRe = new RegExp(
      `\\bwriteFile(?:Sync)?\\s*\\(\\s*(?:[\\w$]+\\.)?join\\s*\\(\\s*(?:${tmpdirSources.join('|')}|${valueAliases.join('|') || '(?!)'})(?![\\w$])`,
      'g'
    );
    for (const match of code.matchAll(tmpdirWriteRe)) {
      violations.push({
        rule: 'no-shared-tmpdir-write',
        file: relFile,
        line: lineAt(starts, match.index),
        detail: 'Create an isolated directory with mkdtempSync(join(tmpdir(), ...)) before writing files in tmpdir().',
      });
    }
    const tmpdirCacheEnvRe = new RegExp(
      `\\b[A-Z0-9_]*CACHE[A-Z0-9_]*\\b\\s*:[^;\\n]*\\bjoin\\s*\\(\\s*(?:${tmpdirSources.join('|')}|${valueAliases.join('|') || '(?!)'})(?![\\w$])`,
      'g'
    );
    for (const match of code.matchAll(tmpdirCacheEnvRe)) {
      violations.push({
        rule: 'no-shared-tmpdir-cache-env',
        file: relFile,
        line: lineAt(starts, match.index),
        detail: 'Do not point cache environment variables to a predictable shared tmpdir() path.',
      });
    }

    if (relFile.startsWith('packages/')) {
      for (const match of code.matchAll(/\bBun\s*\.\s*deflateSync\b/g)) {
        violations.push({
          rule: 'no-bun-deflate-sync',
          file: relFile,
          line: lineAt(starts, match.index),
          detail:
            'Bun.deflateSync emits raw RFC 1951 DEFLATE; use node:zlib deflateSync/deflate or CompressionStream("deflate") for RFC 1950 HTTP deflate.',
        });
      }

      if (
        relFile.startsWith('packages/runtime/src/') ||
        /^packages\/adapters\/(?:node|bun|deno|edge|cloudflare|nextjs)\/src\//.test(relFile)
      ) {
        for (const match of code.matchAll(
          /\b(?:req|request|this\.request|this\._request|this\._req|self\._req)\s*(?:\.\s*(?:arrayBuffer|bytes)\s*\(|\[\s*['"`](?:arrayBuffer|bytes)['"`]\s*\]\s*\()/g
        )) {
          const lineNo = lineAt(starts, match.index);
          const snippet = codeLines.slice(Math.max(0, lineNo - 8), Math.min(codeLines.length, lineNo + 5)).join('\n');
          const isBoundedFallback =
            (/\breadStreamBounded\b/.test(snippet) || /\b_trustedContentLength\b/.test(snippet)) &&
            /\bbyteLength\s*>\s*limit\b/.test(snippet);
          if (!isBoundedFallback) {
            violations.push({
              rule: 'no-unbounded-request-arraybuffer',
              file: relFile,
              line: lineNo,
              detail:
                'Never bypass streaming body limits via request.arrayBuffer()/bytes(); use readStreamBounded() or pre-middleware trusted Content-Length.',
            });
          }
        }
      }

      for (const match of text.matchAll(/\bctx\s*\.\s*headers\s*\.\s*get\s*\(/g)) {
        violations.push({
          rule: 'no-raw-ctx-headers-get',
          file: relFile,
          line: lineAt(starts, match.index),
          detail:
            'NextRush ctx.headers is a plain record, not Web Headers; use ctx.get(headerName) instead of ctx.headers.get(...).',
        });
      }

      if (relFile.startsWith('packages/middleware/form-data/src/storage/')) {
        for (const match of code.matchAll(/(?<!\.)\b(?:writeFile|createWriteStream)\s*\(/g)) {
          violations.push({
            rule: 'no-disk-write-without-nofollow',
            file: relFile,
            line: lineAt(starts, match.index),
            detail:
              'Do not write uploaded files via bare writeFile()/createWriteStream() after lstat(); open with fsConstants.O_NOFOLLOW and write through the returned FileHandle.',
          });
        }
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
