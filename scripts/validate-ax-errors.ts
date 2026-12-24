/// <reference types="node" />

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type AxErrorViolationKind =
  | 'BARE_THROW'
  | 'BARE_REJECT'
  | 'EMPTY_CATCH'
  | 'UNSAFE_STRING_ERR'
  | 'HAND_ROLLED_ENVELOPE';

export interface AxErrorViolation {
  readonly file: string;
  readonly line: number;
  readonly kind: AxErrorViolationKind;
  readonly snippet: string;
}

const BARE_THROW_RE =
  /\bthrow\s+(?:new\s+)?(?:Error|TypeError|RangeError|SyntaxError|URIError|ReferenceError|EvalError)\s*\(/g;
const BARE_REJECT_RE =
  /\breject\s*\(\s*(?:new\s+)?(?:Error|TypeError|RangeError|SyntaxError|URIError|ReferenceError|EvalError)\s*\(/g;
const EMPTY_CATCH_RE = /\bcatch\s*(?:\([^)]*\))?\s*\{(?:\s|\/\/[^\n]*\n|\/\*(?:[^*]|\*(?!\/))*\*\/)*\}/g;
const UNSAFE_STRING_ERR_RE = /\bString\(\s*(?:err|error|e|cause|reason|thrown|ex)\s*\)/g;
const ALLOW_WEB_SPEC_RE = /\/\/\s*ax-allow:\s*web-spec\b/;
const PRIMITIVE_GUARD_RE = /\btypeof\s+(?:err|error|e|cause|reason|thrown|ex)\s*[!=]==/;
const SKIPPED_DIRS = new Set(['node_modules', 'dist', '__tests__', 'coverage', '.turbo', 'conformance']);
const TYPE_UTILITY_NAMES = new Set(['Exclude', 'Extract', 'Pick', 'Omit']);
const VALUE_DECL_KEYWORDS = new Set(['const', 'let', 'var', 'return', 'throw', 'function', 'class']);
const REGEX_PREV_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'in',
  'of',
  'typeof',
  'void',
  'delete',
  'new',
  'yield',
  'await',
  'else',
  'do',
]);

const ENVELOPE_OWNER_PREFIXES: readonly string[] = [
  'packages/errors/src/',
  'packages/types/src/',
  'packages/create-nextrush/src/templates/',
];
const ENVELOPE_OWNER_FILES = new Set<string>([
  'packages/shared/src/error.ts',
  'packages/profiler/src/types.ts',
  'packages/telemetry/src/core/errors.ts',
  'packages/middleware/openapi/src/generate.ts',
  'packages/dev/src/output/cli-output.ts',
]);
const SRC_ERRORS_TS_RE = /(?:^|\/)src\/errors\.ts$/;

function isCanonicalEnvelopeOwner(file: string): boolean {
  const normalized = file.replaceAll('\\', '/');
  if (ENVELOPE_OWNER_FILES.has(normalized)) return true;
  if (ENVELOPE_OWNER_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return true;
  return SRC_ERRORS_TS_RE.test(normalized);
}

interface AxToken {
  readonly kind: 'ident' | 'str' | 'punct';
  readonly text: string;
  readonly line: number;
}

function canStartRegex(prev: AxToken | undefined): boolean {
  if (prev === undefined) return true;
  if (prev.kind === 'ident') return REGEX_PREV_KEYWORDS.has(prev.text);
  if (prev.kind === 'str') return false;
  return (
    prev.text !== ')' &&
    prev.text !== ']' &&
    prev.text !== '}' &&
    prev.text !== '++' &&
    prev.text !== '--'
  );
}

function scanAxSource(source: string): { readonly masked: string; readonly tokens: readonly AxToken[] } {
  const n = source.length;
  const chars = source.split('');
  const tokens: AxToken[] = [];
  const templateBraceDepths: number[] = [];
  let i = 0;
  let line = 1;

  const blankRange = (from: number, to: number): void => {
    for (let k = from; k < to; k++) {
      const c = chars[k]!;
      if (c === '\n') {
        line++;
      } else if (c !== '\r') {
        chars[k] = ' ';
      }
    }
  };

  const scanTemplateChunk = (): void => {
    const start = i;
    const chunkLine = line;
    let hasEscape = false;
    while (i < n) {
      const c = source[i]!;
      if (c === '\\') {
        hasEscape = true;
        i += source[i + 1] === '\r' && source[i + 2] === '\n' ? 3 : 2;
      } else if (c === '`') {
        const raw = source.slice(start, i);
        i++;
        blankRange(start, i);
        tokens.push({ kind: 'str', text: hasEscape ? '' : raw, line: chunkLine });
        return;
      } else if (c === '$' && source[i + 1] === '{') {
        const exprStart = i;
        i += 2;
        blankRange(exprStart, i);
        templateBraceDepths.push(0);
        tokens.push({ kind: 'punct', text: '${', line });
        return;
      } else {
        i++;
      }
    }
    blankRange(start, i);
  };

  while (i < n) {
    const ch = source[i]!;
    if (ch === '\n') {
      line++;
      i++;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v') {
      i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      const start = i;
      i += 2;
      while (i < n && source[i] !== '\n') i++;
      blankRange(start, i);
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const start = i;
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i++;
      if (i < n) i += 2;
      blankRange(start, i);
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i;
      const tokenLine = line;
      i++;
      let hasEscape = false;
      while (i < n) {
        const c = source[i]!;
        if (c === '\\') {
          hasEscape = true;
          i += source[i + 1] === '\r' && source[i + 2] === '\n' ? 3 : 2;
        } else if (c === quote) {
          break;
        } else {
          i++;
        }
      }
      const raw = source.slice(start + 1, i);
      if (i < n) i++;
      blankRange(start, i);
      tokens.push({ kind: 'str', text: hasEscape ? '' : raw, line: tokenLine });
      continue;
    }
    if (ch === '`') {
      const quoteIdx = i++;
      chars[quoteIdx] = ' ';
      scanTemplateChunk();
      continue;
    }
    if (ch === '/' && canStartRegex(tokens[tokens.length - 1])) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n) {
        const c = source[j]!;
        if (c === '\n' || c === '\r') break;
        if (c === '\\') {
          j += 2;
        } else if (c === '[') {
          inClass = true;
          j++;
        } else if (c === ']') {
          inClass = false;
          j++;
        } else if (c === '/' && !inClass) {
          closed = true;
          j++;
          while (j < n && /[a-z]/i.test(source[j]!)) j++;
          break;
        } else {
          j++;
        }
      }
      if (closed) {
        blankRange(i, j);
        tokens.push({ kind: 'str', text: '', line });
        i = j;
        continue;
      }
    }
    if (ch === '{') {
      if (templateBraceDepths.length > 0) {
        templateBraceDepths[templateBraceDepths.length - 1]!++;
      }
      tokens.push({ kind: 'punct', text: '{', line });
      i++;
      continue;
    }
    if (ch === '}') {
      if (templateBraceDepths.length > 0) {
        const depth = templateBraceDepths[templateBraceDepths.length - 1]!;
        if (depth === 0) {
          templateBraceDepths.pop();
          tokens.push({ kind: 'punct', text: '}', line });
          chars[i] = ' ';
          i++;
          scanTemplateChunk();
          continue;
        }
        templateBraceDepths[templateBraceDepths.length - 1] = depth - 1;
      }
      tokens.push({ kind: 'punct', text: '}', line });
      i++;
      continue;
    }
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_' || ch === '$') {
      const start = i++;
      while (i < n && /[\w$]/.test(source[i]!)) i++;
      tokens.push({ kind: 'ident', text: source.slice(start, i), line });
      continue;
    }
    if (ch >= '0' && ch <= '9') {
      i++;
      while (i < n && /[0-9a-zA-Z_.]/.test(source[i]!)) i++;
      tokens.push({ kind: 'str', text: '', line });
      continue;
    }
    const next = source[i + 1];
    if (
      (ch === '=' && (next === '>' || next === '=')) ||
      (ch === '!' && next === '=') ||
      (ch === '+' && next === '+') ||
      (ch === '-' && next === '-') ||
      (ch === '&' && next === '&') ||
      (ch === '|' && next === '|')
    ) {
      tokens.push({ kind: 'punct', text: ch + next, line });
      i += 2;
      continue;
    }
    tokens.push({ kind: 'punct', text: ch, line });
    i++;
  }

  return { masked: chars.join(''), tokens };
}

function buildLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function lineOfOffset(lineStarts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

const TYPE_LINE_CONT_PREV = new Set(['=', '|', '&', ':', ',', '(', '[', '{', '<', '?', '=>']);
const TYPE_LINE_CONT_CUR = new Set(['|', '&', '?', ':', ')', ']', '}', '>', ',']);
const TYPE_LINE_CONT_KEYWORDS = new Set(['extends', 'implements', 'is', 'as', 'satisfies', 'infer', 'keyof', 'readonly']);

function isTypeContextAtBrace(tokens: readonly AxToken[], openBraceIdx: number): boolean {
  if (openBraceIdx < 0) return false;
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let angleDepth = 0;
  let sawEq = false;

  for (let k = openBraceIdx - 1; k >= 0; k--) {
    const tk = tokens[k]!;
    if (tk.kind === 'punct') {
      if (tk.text === ')') {
        parenDepth++;
        continue;
      }
      if (tk.text === '(') {
        if (parenDepth > 0) {
          parenDepth--;
          continue;
        }
        return false;
      }
      if (tk.text === ']') {
        bracketDepth++;
        continue;
      }
      if (tk.text === '[') {
        if (bracketDepth > 0) {
          bracketDepth--;
          continue;
        }
        return false;
      }
      if (tk.text === '}') {
        braceDepth++;
        continue;
      }
      if (tk.text === '{') {
        if (braceDepth > 0) {
          braceDepth--;
          continue;
        }
        return false;
      }
      if (tk.text === '>') {
        angleDepth++;
        continue;
      }
      if (tk.text === '<') {
        if (angleDepth > 0) {
          angleDepth--;
          continue;
        }
        const owner = tokens[k - 1];
        if (owner?.kind === 'ident' && TYPE_UTILITY_NAMES.has(owner.text)) {
          return true;
        }
        continue;
      }
      if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0 && angleDepth === 0) {
        if (tk.text === ';') return false;
        const nextTk = tokens[k + 1];
        if (nextTk !== undefined && nextTk.line > tk.line) {
          const prevContinues = TYPE_LINE_CONT_PREV.has(tk.text);
          const curContinues =
            (nextTk.kind === 'punct' && TYPE_LINE_CONT_CUR.has(nextTk.text)) ||
            (nextTk.kind === 'ident' && TYPE_LINE_CONT_KEYWORDS.has(nextTk.text));
          if (!prevContinues && !curContinues) return false;
        }
        if (tk.text === '=') sawEq = true;
      }
      continue;
    }

    if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0 && angleDepth === 0 && tk.kind === 'ident') {
      const nextTk = tokens[k + 1];
      if (nextTk !== undefined && nextTk.line > tk.line) {
        const prevContinues = TYPE_LINE_CONT_KEYWORDS.has(tk.text);
        const curContinues =
          (nextTk.kind === 'punct' && TYPE_LINE_CONT_CUR.has(nextTk.text)) ||
          (nextTk.kind === 'ident' && TYPE_LINE_CONT_KEYWORDS.has(nextTk.text));
        if (!prevContinues && !curContinues) return false;
      }
      if (tk.text === 'interface') return true;
      if (tk.text === 'type' && sawEq) return true;
      if (VALUE_DECL_KEYWORDS.has(tk.text)) return false;
    }
  }
  return false;
}

function hasWebSpecAllowance(lines: readonly string[], lineIndex: number): boolean {
  const current = lines[lineIndex] ?? '';
  const previous = lineIndex > 0 ? (lines[lineIndex - 1] ?? '') : '';
  return ALLOW_WEB_SPEC_RE.test(current) || ALLOW_WEB_SPEC_RE.test(previous);
}

export function scanSourceForAxErrors(source: string, file: string): AxErrorViolation[] {
  const violations: AxErrorViolation[] = [];
  const lines = source.split('\n');
  const checkEnvelope = !isCanonicalEnvelopeOwner(file);
  const { masked, tokens } = scanAxSource(source);
  const lineStarts = buildLineStarts(source);

  for (const match of masked.matchAll(BARE_THROW_RE)) {
    const lineNo = lineOfOffset(lineStarts, match.index);
    const lineIndex = lineNo - 1;
    if (!hasWebSpecAllowance(lines, lineIndex)) {
      violations.push({
        file,
        line: lineNo,
        kind: 'BARE_THROW',
        snippet: (lines[lineIndex] ?? '').trim().slice(0, 120),
      });
    }
  }

  for (const match of masked.matchAll(UNSAFE_STRING_ERR_RE)) {
    const lineNo = lineOfOffset(lineStarts, match.index);
    const lineIndex = lineNo - 1;
    const lineStart = lineStarts[lineIndex] ?? 0;
    const lineEnd = lineIndex + 1 < lineStarts.length ? lineStarts[lineIndex + 1]! : masked.length;
    if (!PRIMITIVE_GUARD_RE.test(masked.slice(lineStart, lineEnd))) {
      violations.push({
        file,
        line: lineNo,
        kind: 'UNSAFE_STRING_ERR',
        snippet: (lines[lineIndex] ?? '').trim().slice(0, 120),
      });
    }
  }

  for (const match of masked.matchAll(BARE_REJECT_RE)) {
    const lineNo = lineOfOffset(lineStarts, match.index);
    const lineIndex = lineNo - 1;
    if (!hasWebSpecAllowance(lines, lineIndex)) {
      violations.push({
        file,
        line: lineNo,
        kind: 'BARE_REJECT',
        snippet: (lines[lineIndex] ?? '').trim().slice(0, 120),
      });
    }
  }

  if (checkEnvelope) {
    const braceStack: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tk = tokens[i]!;
      if (tk.kind === 'punct') {
        if (tk.text === '{' || tk.text === '${') {
          braceStack.push(tk.text === '{' ? i : -1);
          continue;
        }
        if (tk.text === '}') {
          braceStack.pop();
          continue;
        }
      }
      if ((tk.kind !== 'ident' && tk.kind !== 'str') || tk.text !== 'schema') continue;
      const isComputedKey =
        tk.kind === 'str' &&
        tokens[i - 1]?.kind === 'punct' &&
        tokens[i - 1]!.text === '[' &&
        tokens[i + 1]?.kind === 'punct' &&
        tokens[i + 1]!.text === ']';
      const prev = isComputedKey ? tokens[i - 2] : tokens[i - 1];
      if (prev === undefined || prev.kind !== 'punct' || (prev.text !== '{' && prev.text !== ',')) {
        continue;
      }
      const colonIdx = isComputedKey ? i + 2 : i + 1;
      const colon = tokens[colonIdx];
      const value = tokens[colonIdx + 1];
      if (
        colon?.kind !== 'punct' ||
        colon.text !== ':' ||
        value?.kind !== 'str' ||
        value.text !== 'nextrush.error.v1'
      ) {
        continue;
      }
      const after = tokens[colonIdx + 2];
      if (after?.kind === 'punct' && after.text === ';') continue;
      const openBraceIdx = braceStack[braceStack.length - 1] ?? -1;
      if (isTypeContextAtBrace(tokens, openBraceIdx)) continue;
      violations.push({
        file,
        line: tk.line,
        kind: 'HAND_ROLLED_ENVELOPE',
        snippet: (lines[tk.line - 1] ?? '').trim().slice(0, 120),
      });
    }
  }

  for (const match of source.matchAll(EMPTY_CATCH_RE)) {
    const offset = match.index;
    const lineNo = lineOfOffset(lineStarts, offset);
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
