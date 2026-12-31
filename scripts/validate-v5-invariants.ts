/// <reference types="node" />

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface V5Violation {
  readonly rule:
    | 'no-deprecated-tag'
    | 'no-deprecated-disable'
    | 'symbol-for-owner'
    | 'symbol-for-duplicate'
    | 'l1-node-import'
    | 'l1-dist-node-import'
    | 'deadline-raw-register'
    | 'phase3-boundary'
    | 'workflow-test-name'
    | 'no-dynamic-delete-hotpath'
    | 'no-hasown-legacy'
    | 'audit-checklist-math'
    | 'rfc-index-count'
    | 'public-package-count';
  readonly file: string;
  readonly detail: string;
}

const SYMBOL_FOR_OWNER_ALLOWLIST: readonly string[] = [
  'packages/http-codec/src/symbols.ts',
  'packages/stage-meta/src/symbols.ts',
  'packages/errors/src/structured.ts',
  'packages/stream/src/symbols.ts',
  'packages/runtime/src/symbols.ts',
  'packages/otel/src/symbols.ts',
  'packages/core/src/symbols.ts',
  'packages/class/src/symbols.ts',
  'packages/ax/src/symbols.ts',
  'packages/di/src/metadata.ts',
  'packages/di/src/types.ts',
  'packages/class/src/types.ts',
  'packages/adapters/node/src/context.ts',
  'packages/middleware/form-data/src/storage/memory.ts',
  'packages/create-nextrush/src/errors.ts',
  'packages/runtime/src/wait-until.ts',
  'packages/config/src/symbols.ts',
];

const PORTABLE_DIRS: readonly string[] = [
  'packages/types/src',
  'packages/http-codec/src',
  'packages/stage-meta/src',
  'packages/schema/src',
  'packages/stage/src',
  'packages/ax/src',
  'packages/observe/src',
  'packages/errors/src',
  'packages/di/src',
  'packages/class/src',
  'packages/cls/src',
  'packages/config/src',
  'packages/identity/auth/src',
  'packages/identity/tenancy/src',
  'packages/core/src',
  'packages/router/src',
  'packages/runtime/src',
  'packages/stream/src',
  'packages/telemetry/src/core',
  'packages/middleware/body-parser/src',
  'packages/middleware/cookies/src',
  'packages/middleware/cors/src',
  'packages/middleware/csrf/src',
  'packages/middleware/form-data/src',
  'packages/middleware/health/src',
  'packages/middleware/helmet/src',
  'packages/middleware/logger/src',
  'packages/middleware/openapi/src',
  'packages/middleware/rate-limit/src',
  'packages/middleware/request-id/src',
  'packages/middleware/security/src',
  'packages/middleware/validation/src',
  'packages/extensions/events/src',
  'packages/extensions/schedule/src',
  'packages/adapters/edge/src',
  'packages/interop/express-bridge/src',
];

const NODE_IMPORT_EXCEPTIONS = new Set<string>([
  'packages/cls/src/index.ts',
  'packages/config/src/files.ts',
  'packages/middleware/form-data/src/storage/disk.ts',
]);

const PORTABLE_DIST_FILES: readonly string[] = [
  'packages/otel/dist/edge.js',
  'packages/profiler/dist/edge.js',
  'packages/extensions/websocket/dist/index.js',
];

const DIST_NODE_IMPORT_EXCEPTIONS = new Set<string>([
  'packages/cls/dist/index.js',
  'packages/config/dist/files.js',
  'packages/middleware/form-data/dist/disk.js',
]);

const DIST_NODE_IMPORT_EXCEPTION_PREFIXES: readonly string[] = [
  'packages/telemetry/dist/diagnostics/',
];

const ALLOWED_DUPLICATE_SYMBOL_FOR_KEYS = new Map<string, ReadonlySet<string>>([
  [
    'nextrush.error.v1',
    new Set<string>(['packages/errors/src/structured.ts', 'packages/create-nextrush/src/errors.ts']),
  ],
]);

const NODE_BUILTINS =
  'assert|async_hooks|buffer|child_process|cluster|crypto|dgram|dns|events|fs|http|http2|https|module|net|os|path|perf_hooks|process|querystring|readline|stream|string_decoder|timers|tls|tty|url|util|v8|vm|worker_threads|zlib';
const NODE_BUILTIN_SPEC_RE = new RegExp(`^(?:node:.+|(?:${NODE_BUILTINS})(?:/.*)?)$`);
const UNGUARDED_PROCESS_RE = /(?<![.\w$])process\.(?:env|versions|argv|cwd|exit|nextTick|platform|arch|pid|stdout|stderr)\b/;
const DEPRECATED_TAG_RE = /@deprecated\b/;
const DEPRECATED_DISABLE_RE = /(?:eslint|oxlint)-disable[^\n]*no-deprecated/;
const PROCESS_GUARD_RE = /typeof\s+process\s*[!=]==?\s*['"]undefined['"]/;
const EARLY_RETURN_PROCESS_GUARD_RE =
  /if\s*\(\s*typeof\s+process\s*===?\s*['"]undefined['"]\s*\)\s*(?:return|throw)\b/;
const DEADLINE_RAW_REGISTER_RE = /\.(?:registerArg|registerId)\s*\(/;
const DEADLINE_RAW_ALLOW = new Set<string>(['packages/runtime/src/deadline-scheduler.ts']);
const HOT_PATH_NO_DYNAMIC_DELETE_PREFIXES: readonly string[] = [
  'packages/runtime/src/',
  'packages/core/src/',
  'packages/router/src/',
  'packages/middleware/cookies/src/',
];
const REFLECT_DELETE_ALLOW = new Set<string>([
  'packages/core/src/application-boot.ts',
  'packages/runtime/src/headers.ts',
]);
const PHASE3_BOUNDARY_RE = /\b(?:detectAnomal\w*|anomal(?:y|ies)|timeSeriesWindow)\b/i;
const WORKFLOW_TEST_NAME_RE =
  /(?:^|[-_.])(?:wave\d+|stage\d+|m\d+(?:-\d+)?|s\d+|phase\d+|step\d+|issue\d+)(?:[-_.]|$)/i;

const MASK_REGEX_PREV_KEYWORDS = new Set<string>([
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

function maskSourcePreservingOffsets(
  source: string,
  includeCommentsStripped: boolean
): {
  readonly codeOnly: string;
  readonly commentsStripped: string;
} {
  const n = source.length;
  const codeParts: string[] = [];
  const noCommentParts: string[] | null = includeCommentsStripped ? [] : null;
  let lastCode = 0;
  let lastNoComment = 0;
  const templateBraceDepths: number[] = [];
  let lastSigChar = '';
  let lastSigWord = '';
  let noCloseBracketBefore = -1;
  let noSlashBefore = -1;
  let i = 0;

  const blankRange = (parts: string[], from: number, to: number): void => {
    let segStart = from;
    for (let k = from; k < to; k++) {
      const c = source[k]!;
      if (c === '\n' || c === '\r') {
        if (k > segStart) parts.push(' '.repeat(k - segStart));
        parts.push(c);
        segStart = k + 1;
      }
    }
    if (to > segStart) parts.push(' '.repeat(to - segStart));
  };

  const blankCode = (from: number, to: number): void => {
    if (from > lastCode) codeParts.push(source.slice(lastCode, from));
    blankRange(codeParts, from, to);
    lastCode = to;
  };

  const blankComment = (from: number, to: number): void => {
    blankCode(from, to);
    if (noCommentParts !== null) {
      if (from > lastNoComment) noCommentParts.push(source.slice(lastNoComment, from));
      blankRange(noCommentParts, from, to);
      lastNoComment = to;
    }
  };

  const canStartMaskRegex = (): boolean => {
    if (lastSigChar === '') return true;
    if (lastSigWord.length > 0) return MASK_REGEX_PREV_KEYWORDS.has(lastSigWord);
    return '([{},;:!=&|?~^+-*%<>'.includes(lastSigChar);
  };

  const scanTemplateChunk = (): void => {
    const start = i;
    while (i < n) {
      const c = source[i]!;
      if (c === '\\') {
        i += source[i + 1] === '\r' && source[i + 2] === '\n' ? 3 : 2;
      } else if (c === '`') {
        i++;
        blankCode(start, i);
        lastSigChar = '`';
        lastSigWord = '';
        return;
      } else if (c === '$' && source[i + 1] === '{') {
        blankCode(start, i + 2);
        i += 2;
        templateBraceDepths.push(0);
        lastSigChar = '(';
        lastSigWord = '';
        return;
      } else {
        i++;
      }
    }
    blankCode(start, i);
  };

  while (i < n) {
    const ch = source[i]!;
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v') {
      i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      const start = i;
      i += 2;
      while (i < n && source[i] !== '\n') i++;
      blankComment(start, i);
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const start = i;
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i++;
      if (i < n) i += 2;
      blankComment(start, i);
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i++;
      while (i < n) {
        const c = source[i]!;
        if (c === '\\') {
          i += source[i + 1] === '\r' && source[i + 2] === '\n' ? 3 : 2;
        } else if (c === quote) {
          i++;
          break;
        } else {
          i++;
        }
      }
      blankCode(start, i);
      lastSigChar = quote;
      lastSigWord = '';
      continue;
    }
    if (ch === '`') {
      const start = i++;
      blankCode(start, i);
      scanTemplateChunk();
      continue;
    }
    if (ch === '/' && i >= noSlashBefore && canStartMaskRegex()) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n) {
        const c = source[j]!;
        if (c === '\n' || c === '\r') break;
        if (c === '\\') {
          j += 2;
        } else if (c === '[') {
          if (j < noCloseBracketBefore) break;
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
        blankCode(i, j);
        i = j;
        lastSigChar = '"';
        lastSigWord = '';
        continue;
      }
      if (inClass) {
        noCloseBracketBefore = Math.max(noCloseBracketBefore, j);
      } else {
        noSlashBefore = Math.max(noSlashBefore, j);
      }
    }
    if (ch === '{') {
      if (templateBraceDepths.length > 0) {
        templateBraceDepths[templateBraceDepths.length - 1]!++;
      }
      lastSigChar = '{';
      lastSigWord = '';
      i++;
      continue;
    }
    if (ch === '}') {
      if (templateBraceDepths.length > 0) {
        const depth = templateBraceDepths[templateBraceDepths.length - 1]!;
        if (depth === 0) {
          templateBraceDepths.pop();
          blankCode(i, i + 1);
          i++;
          scanTemplateChunk();
          continue;
        }
        templateBraceDepths[templateBraceDepths.length - 1] = depth - 1;
      }
      lastSigChar = '}';
      lastSigWord = '';
      i++;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i++;
      while (i < n && /[\w$]/.test(source[i]!)) i++;
      lastSigWord = source.slice(start, i);
      lastSigChar = source[i - 1]!;
      continue;
    }
    lastSigChar = ch;
    lastSigWord = '';
    i++;
  }

  let codeOnly: string;
  if (codeParts.length === 0) {
    codeOnly = source;
  } else {
    if (lastCode < n) codeParts.push(source.slice(lastCode));
    codeOnly = codeParts.join('');
  }

  let commentsStripped = source;
  if (noCommentParts !== null && noCommentParts.length > 0) {
    if (lastNoComment < n) noCommentParts.push(source.slice(lastNoComment));
    commentsStripped = noCommentParts.join('');
  }

  return { codeOnly, commentsStripped };
}

function hasUnmaskedGuardMatch(
  re: RegExp,
  commentsStripped: string,
  codeOnly: string,
  start: number,
  end: number,
): boolean {
  const slice = commentsStripped.slice(start, end);
  const globalRe = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  for (const m of slice.matchAll(globalRe)) {
    const absIdx = start + (m.index ?? 0);
    const procOffset = m[0].indexOf('process');
    if (
      codeOnly[absIdx] !== ' ' &&
      (procOffset === -1 || codeOnly.startsWith('process', absIdx + procOffset))
    ) {
      return true;
    }
  }
  return false;
}

function hasUnguardedProcessAccess(codeOnly: string, commentsStripped: string): boolean {
  const matches = codeOnly.matchAll(new RegExp(UNGUARDED_PROCESS_RE.source, 'g'));
  for (const match of matches) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const windowStart = Math.max(0, start - 160);
    const strippedBefore = codeOnly.slice(windowStart, start);
    const stmtBoundary = Math.max(
      strippedBefore.lastIndexOf(';'),
      strippedBefore.lastIndexOf('}'),
      strippedBefore.lastIndexOf('{')
    );
    const stmtStart = stmtBoundary === -1 ? windowStart : windowStart + stmtBoundary + 1;
    if (hasUnmaskedGuardMatch(PROCESS_GUARD_RE, commentsStripped, codeOnly, stmtStart, end + 40)) continue;

    let guarded = false;
    let depth = 0;
    for (let i = start - 1; i >= 0; i--) {
      const ch = codeOnly[i];
      if (ch === '}') {
        depth++;
      } else if (ch === '{') {
        if (depth > 0) {
          depth--;
        } else {
          const headerStart = Math.max(0, i - 160);
          const headerStripped = codeOnly.slice(headerStart, i);
          const prevSep = Math.max(
            headerStripped.lastIndexOf(';'),
            headerStripped.lastIndexOf('{'),
            headerStripped.lastIndexOf('}')
          );
          const condStart = prevSep === -1 ? headerStart : headerStart + prevSep + 1;
          if (hasUnmaskedGuardMatch(PROCESS_GUARD_RE, commentsStripped, codeOnly, condStart, i)) {
            guarded = true;
            break;
          }
          if (hasUnmaskedGuardMatch(EARLY_RETURN_PROCESS_GUARD_RE, commentsStripped, codeOnly, i + 1, start)) {
            guarded = true;
            break;
          }
        }
      }
    }
    if (!guarded) return true;
  }
  return false;
}

interface JsToken {
  readonly kind: 'ident' | 'str' | 'punct';
  readonly text: string;
  readonly lineBefore: boolean;
}

const REGEX_PREV_KEYWORDS = new Set<string>([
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

function canStartRegex(prev: JsToken | undefined): boolean {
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

function tokenizeJsTs(source: string): JsToken[] {
  const tokens: JsToken[] = [];
  const templateBraceDepths: number[] = [];
  const n = source.length;
  let i = 0;
  let noCloseBracketBefore = -1;
  let noSlashBefore = -1;
  let seenNewline = false;

  const pushToken = (kind: JsToken['kind'], text: string): void => {
    tokens.push({ kind, text, lineBefore: seenNewline });
    seenNewline = false;
  };

  const scanTemplateChunk = (isStart: boolean): void => {
    const start = i;
    let hasEscape = false;
    while (i < n) {
      const c = source[i]!;
      if (c === '\\') {
        hasEscape = true;
        i += source[i + 1] === '\r' && source[i + 2] === '\n' ? 3 : 2;
      } else if (c === '`') {
        const raw = source.slice(start, i);
        i++;
        if (isStart) {
          pushToken('str', hasEscape ? '' : raw);
        } else {
          pushToken('str', '');
        }
        return;
      } else if (c === '$' && source[i + 1] === '{') {
        i += 2;
        templateBraceDepths.push(0);
        pushToken('punct', '${');
        return;
      } else {
        i++;
      }
    }
  };

  while (i < n) {
    const ch = source[i]!;
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v') {
      if (ch === '\n' || ch === '\r') seenNewline = true;
      i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < n && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n' || source[i] === '\r') seenNewline = true;
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      const start = ++i;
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
      const raw = source.slice(start, i);
      if (i < n) i++;
      pushToken('str', hasEscape ? '' : raw);
      continue;
    }
    if (ch === '`') {
      i++;
      scanTemplateChunk(true);
      continue;
    }
    if (ch === '/' && i >= noSlashBefore && canStartRegex(tokens[tokens.length - 1])) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n) {
        const c = source[j]!;
        if (c === '\n' || c === '\r') break;
        if (c === '\\') {
          j += 2;
        } else if (c === '[') {
          if (j < noCloseBracketBefore) break;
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
        i = j;
        pushToken('str', '');
        continue;
      }
      if (inClass) {
        noCloseBracketBefore = Math.max(noCloseBracketBefore, j);
      } else {
        noSlashBefore = Math.max(noSlashBefore, j);
      }
    }
    if (ch === '{') {
      if (templateBraceDepths.length > 0) {
        templateBraceDepths[templateBraceDepths.length - 1]!++;
      }
      pushToken('punct', '{');
      i++;
      continue;
    }
    if (ch === '}') {
      if (templateBraceDepths.length > 0) {
        const depth = templateBraceDepths[templateBraceDepths.length - 1]!;
        if (depth === 0) {
          templateBraceDepths.pop();
          pushToken('punct', '}');
          i++;
          scanTemplateChunk(false);
          continue;
        }
        templateBraceDepths[templateBraceDepths.length - 1] = depth - 1;
      }
      pushToken('punct', '}');
      i++;
      continue;
    }
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_' || ch === '$' || ch === '#') {
      const start = i++;
      while (i < n && /[\w$]/.test(source[i]!)) i++;
      pushToken('ident', source.slice(start, i));
      continue;
    }
    if (ch >= '0' && ch <= '9') {
      i++;
      while (i < n && /[0-9a-zA-Z_.]/.test(source[i]!)) i++;
      pushToken('str', '');
      continue;
    }
    const next = source[i + 1];
    if (ch === '?' && next === '.' && !(source[i + 2]! >= '0' && source[i + 2]! <= '9')) {
      pushToken('punct', '?.');
      i += 2;
      continue;
    }
    if (
      (ch === '=' && (next === '>' || next === '=')) ||
      (ch === '!' && next === '=') ||
      (ch === '+' && next === '+') ||
      (ch === '-' && next === '-') ||
      (ch === '&' && next === '&') ||
      (ch === '|' && next === '|') ||
      (ch === '?' && next === '?') ||
      (ch === '<' && next === '=') ||
      (ch === '>' && next === '=')
    ) {
      pushToken('punct', ch + next);
      i += 2;
      continue;
    }
    pushToken('punct', ch);
    i++;
  }
  return tokens;
}

function buildTokenMatchTables(tokens: readonly JsToken[]): {
  readonly matchClose: Int32Array;
  readonly matchOpen: Int32Array;
} {
  const matchClose = new Int32Array(tokens.length).fill(-1);
  const matchOpen = new Int32Array(tokens.length).fill(-1);
  const parenStack: number[] = [];
  const bracketStack: number[] = [];
  const braceStack: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.kind !== 'punct') continue;
    if (t.text === '(') parenStack.push(i);
    else if (t.text === '[') bracketStack.push(i);
    else if (t.text === '{') braceStack.push(i);
    else if (t.text === ')') {
      const open = parenStack.pop();
      if (open !== undefined) {
        matchClose[open] = i;
        matchOpen[i] = open;
      }
    } else if (t.text === ']') {
      const open = bracketStack.pop();
      if (open !== undefined) {
        matchClose[open] = i;
        matchOpen[i] = open;
      }
    } else if (t.text === '}') {
      const open = braceStack.pop();
      if (open !== undefined) {
        matchClose[open] = i;
        matchOpen[i] = open;
      }
    }
  }
  return { matchClose, matchOpen };
}

const LINE_CONT_PREV_PUNCTS = new Set<string>([
  '.',
  '?.',
  '=',
  ':',
  '?',
  '(',
  '[',
  '{',
  ',',
  '+',
  '-',
  '*',
  '/',
  '&&',
  '||',
  '??',
  '=>',
  '==',
  '!=',
  '<=',
  '>=',
  '<',
  '>',
]);

const LINE_CONT_CUR_PUNCTS = new Set<string>(['.', '?.', ')', ']', '}', '!', '?', ':', '&&', '||', '??']);

function isAsiBoundary(prev: JsToken | undefined, cur: JsToken): boolean {
  if (!cur.lineBefore || prev === undefined) return false;
  if (prev.kind === 'punct' && LINE_CONT_PREV_PUNCTS.has(prev.text)) return false;
  if (cur.kind === 'punct' && LINE_CONT_CUR_PUNCTS.has(cur.text)) return false;
  if (cur.kind === 'ident' && (cur.text === 'as' || cur.text === 'satisfies')) return false;
  return true;
}

function buildNextDelimTable(
  tokens: readonly JsToken[],
  matchClose: Int32Array,
  matchOpen: Int32Array
): Int32Array {
  const n = tokens.length;
  const nextDelim = new Int32Array(n).fill(n);
  const stack: number[] = [];
  let curDelim = n;
  for (let i = n - 1; i >= 0; i--) {
    const t = tokens[i]!;
    if (t.kind === 'punct') {
      if ((t.text === ')' || t.text === ']' || t.text === '}') && matchOpen[i] !== -1) {
        nextDelim[i] = i;
        stack.push(curDelim);
        curDelim = i;
        continue;
      }
      if ((t.text === '(' || t.text === '[' || t.text === '{') && matchClose[i] !== -1) {
        curDelim = stack.pop() ?? n;
        nextDelim[i] = curDelim;
        if (isAsiBoundary(tokens[i - 1], t)) curDelim = i;
        continue;
      }
      if (t.text === '=' || t.text === ';' || t.text === ',') {
        curDelim = i;
        nextDelim[i] = i;
        continue;
      }
    }
    nextDelim[i] = curDelim;
    if (isAsiBoundary(tokens[i - 1], t)) curDelim = i;
  }
  return nextDelim;
}

function isMemberSep(t: JsToken | undefined): boolean {
  return t !== undefined && t.kind === 'punct' && (t.text === '.' || t.text === '?.');
}

function unwrapTsExpr(
  tokens: readonly JsToken[],
  start: number,
  end: number,
  matchClose: Int32Array
): readonly [number, number] {
  let lo = start;
  let hi = end;
  while (lo < hi) {
    let changed = false;
    while (
      lo < hi &&
      tokens[lo]!.kind === 'punct' &&
      tokens[lo]!.text === '(' &&
      matchClose[lo] === hi - 1
    ) {
      lo++;
      hi--;
      changed = true;
    }
    while (lo < hi && tokens[hi - 1]!.kind === 'punct' && tokens[hi - 1]!.text === '!') {
      hi--;
      changed = true;
    }
    let k = lo;
    while (k < hi) {
      const tk = tokens[k]!;
      if (tk.kind === 'punct' && (tk.text === '(' || tk.text === '[' || tk.text === '{')) {
        const close = matchClose[k] ?? -1;
        if (close === -1 || close >= hi) break;
        k = close + 1;
        continue;
      }
      if (tk.kind === 'ident' && (tk.text === 'as' || tk.text === 'satisfies')) {
        hi = k;
        changed = true;
        break;
      }
      k++;
    }
    if (!changed) break;
  }
  return [lo, hi];
}

type AliasKind = 'reflect' | 'proto' | 'hasOwnFn' | 'shadowed';

function isReflectExpr(
  tokens: readonly JsToken[],
  start: number,
  end: number,
  matchClose: Int32Array,
  activeAliases: ReadonlyMap<string, AliasKind>
): boolean {
  const [lo, hi] = unwrapTsExpr(tokens, start, end, matchClose);
  const len = hi - lo;
  if (len === 1) {
    const t = tokens[lo]!;
    return t.kind === 'ident' && activeAliases.get(t.text) === 'reflect';
  }
  if (
    len === 3 &&
    tokens[lo]!.kind === 'ident' &&
    tokens[lo]!.text === 'globalThis' &&
    activeAliases.get('globalThis') !== 'shadowed' &&
    isMemberSep(tokens[lo + 1]) &&
    tokens[lo + 2]!.kind === 'ident' &&
    tokens[lo + 2]!.text === 'Reflect'
  ) {
    return true;
  }
  if (
    len === 4 &&
    tokens[lo]!.kind === 'ident' &&
    tokens[lo]!.text === 'globalThis' &&
    activeAliases.get('globalThis') !== 'shadowed' &&
    tokens[lo + 1]!.kind === 'punct' &&
    tokens[lo + 1]!.text === '[' &&
    tokens[lo + 2]!.kind === 'str' &&
    tokens[lo + 2]!.text === 'Reflect' &&
    tokens[lo + 3]!.kind === 'punct' &&
    tokens[lo + 3]!.text === ']'
  ) {
    return true;
  }
  return false;
}

function isObjectProtoExpr(
  tokens: readonly JsToken[],
  start: number,
  end: number,
  matchClose: Int32Array,
  activeAliases: ReadonlyMap<string, AliasKind>,
  allowEmptyObjectLiteral: boolean
): boolean {
  const [lo, hi] = unwrapTsExpr(tokens, start, end, matchClose);
  const len = hi - lo;
  if (len === 1) {
    const t = tokens[lo]!;
    return t.kind === 'ident' && activeAliases.get(t.text) === 'proto';
  }
  if (
    allowEmptyObjectLiteral &&
    len === 2 &&
    tokens[lo]!.kind === 'punct' &&
    tokens[lo]!.text === '{' &&
    tokens[lo + 1]!.kind === 'punct' &&
    tokens[lo + 1]!.text === '}'
  ) {
    return true;
  }
  let cur = lo;
  if (
    cur + 2 < hi &&
    tokens[cur]!.kind === 'ident' &&
    tokens[cur]!.text === 'globalThis' &&
    isMemberSep(tokens[cur + 1])
  ) {
    cur += 2;
  }
  if (
    cur + 2 === hi - 1 &&
    tokens[cur]!.kind === 'ident' &&
    tokens[cur]!.text === 'Object' &&
    isMemberSep(tokens[cur + 1]) &&
    tokens[cur + 2]!.kind === 'ident' &&
    tokens[cur + 2]!.text === 'prototype'
  ) {
    return true;
  }
  if (
    cur + 3 < hi &&
    tokens[cur]!.kind === 'ident' &&
    tokens[cur]!.text === 'Object' &&
    isMemberSep(tokens[cur + 1]) &&
    tokens[cur + 2]!.kind === 'ident' &&
    tokens[cur + 2]!.text === 'getPrototypeOf' &&
    tokens[cur + 3]!.kind === 'punct' &&
    tokens[cur + 3]!.text === '(' &&
    matchClose[cur + 3] === hi - 1
  ) {
    return true;
  }
  if (
    cur + 3 < hi &&
    tokens[cur]!.kind === 'ident' &&
    tokens[cur]!.text === 'new' &&
    tokens[cur + 1]!.kind === 'ident' &&
    tokens[cur + 1]!.text === 'Object' &&
    tokens[cur + 2]!.kind === 'punct' &&
    tokens[cur + 2]!.text === '(' &&
    matchClose[cur + 2] === hi - 1
  ) {
    return true;
  }
  return false;
}

function isDetachedHasOwnExpr(
  tokens: readonly JsToken[],
  start: number,
  end: number,
  matchClose: Int32Array,
  activeAliases: ReadonlyMap<string, AliasKind>
): boolean {
  const [lo, hi] = unwrapTsExpr(tokens, start, end, matchClose);
  if (hi - lo === 1 && tokens[lo]!.kind === 'ident' && activeAliases.get(tokens[lo]!.text) === 'hasOwnFn') {
    return true;
  }
  if (hi - lo >= 2 && isMemberSep(tokens[hi - 2]) && tokens[hi - 1]!.kind === 'ident' && tokens[hi - 1]!.text === 'hasOwnProperty') {
    return true;
  }
  if (
    hi - lo >= 3 &&
    tokens[hi - 3]!.kind === 'punct' &&
    tokens[hi - 3]!.text === '[' &&
    tokens[hi - 2]!.kind === 'str' &&
    tokens[hi - 2]!.text === 'hasOwnProperty' &&
    tokens[hi - 1]!.kind === 'punct' &&
    tokens[hi - 1]!.text === ']'
  ) {
    return true;
  }
  return false;
}

function skipOptionalTypeAnnotation(
  tokens: readonly JsToken[],
  start: number,
  nextDelim: Int32Array
): number {
  if (start >= tokens.length || tokens[start]!.kind !== 'punct' || tokens[start]!.text !== ':') {
    return start;
  }
  return start + 1 < tokens.length ? nextDelim[start + 1]! : tokens.length;
}

function receiverEndsWithReflect(
  tokens: readonly JsToken[],
  endExclusive: number,
  matchOpen: Int32Array,
  matchClose: Int32Array,
  activeAliases: ReadonlyMap<string, AliasKind>
): boolean {
  let hi = endExclusive;
  while (hi > 0 && tokens[hi - 1]!.kind === 'punct' && tokens[hi - 1]!.text === '!') {
    hi--;
  }
  if (hi <= 0) return false;
  if (tokens[hi - 1]!.kind === 'punct' && tokens[hi - 1]!.text === ')') {
    const open = matchOpen[hi - 1] ?? -1;
    if (open !== -1) {
      return isReflectExpr(tokens, open, hi, matchClose, activeAliases);
    }
    return false;
  }
  if (tokens[hi - 1]!.kind === 'ident' && activeAliases.get(tokens[hi - 1]!.text) === 'reflect') {
    return true;
  }
  if (
    hi >= 3 &&
    tokens[hi - 3]!.kind === 'ident' &&
    tokens[hi - 3]!.text === 'globalThis' &&
    activeAliases.get('globalThis') !== 'shadowed' &&
    isMemberSep(tokens[hi - 2]) &&
    tokens[hi - 1]!.kind === 'ident' &&
    tokens[hi - 1]!.text === 'Reflect'
  ) {
    return true;
  }
  if (
    hi >= 4 &&
    tokens[hi - 4]!.kind === 'ident' &&
    tokens[hi - 4]!.text === 'globalThis' &&
    activeAliases.get('globalThis') !== 'shadowed' &&
    tokens[hi - 3]!.kind === 'punct' &&
    tokens[hi - 3]!.text === '[' &&
    tokens[hi - 2]!.kind === 'str' &&
    tokens[hi - 2]!.text === 'Reflect' &&
    tokens[hi - 1]!.kind === 'punct' &&
    tokens[hi - 1]!.text === ']'
  ) {
    return true;
  }
  return false;
}

function receiverEndsWithObjectProto(
  tokens: readonly JsToken[],
  endExclusive: number,
  matchOpen: Int32Array,
  matchClose: Int32Array,
  activeAliases: ReadonlyMap<string, AliasKind>
): boolean {
  let hi = endExclusive;
  while (hi > 0 && tokens[hi - 1]!.kind === 'punct' && tokens[hi - 1]!.text === '!') {
    hi--;
  }
  if (hi <= 0) return false;
  const last = tokens[hi - 1]!;
  if (last.kind === 'ident') {
    if (last.text === 'Object') {
      return activeAliases.get('Object') !== 'shadowed';
    }
    if (last.text === 'prototype') {
      const owner = hi >= 3 && isMemberSep(tokens[hi - 2]) ? tokens[hi - 3] : undefined;
      if (owner?.kind === 'ident' && activeAliases.get(owner.text) === 'shadowed') {
        return false;
      }
      return true;
    }
    return activeAliases.get(last.text) === 'proto';
  }
  if (last.kind === 'punct' && last.text === '}') {
    const open = matchOpen[hi - 1] ?? -1;
    return open !== -1 && open + 1 === hi - 1;
  }
  if (last.kind === 'punct' && last.text === ')') {
    const open = matchOpen[hi - 1] ?? -1;
    if (open === -1) return false;
    return isObjectProtoExpr(tokens, open, hi, matchClose, activeAliases, true);
  }
  return false;
}

function destructuringContainsPropertyKey(
  tokens: readonly JsToken[],
  openBrace: number,
  closeBrace: number,
  matchClose: Int32Array,
  name: string
): boolean {
  let i = openBrace + 1;
  while (i < closeBrace) {
    const t = tokens[i]!;
    if (t.kind === 'ident' && t.text === name) {
      return true;
    }
    if (t.kind === 'str' && t.text === name) {
      return true;
    }
    if (
      t.kind === 'punct' &&
      t.text === '[' &&
      i + 2 < closeBrace &&
      tokens[i + 1]!.kind === 'str' &&
      tokens[i + 1]!.text === name &&
      tokens[i + 2]!.kind === 'punct' &&
      tokens[i + 2]!.text === ']'
    ) {
      return true;
    }
    while (i < closeBrace) {
      const cur = tokens[i]!;
      if (cur.kind === 'punct') {
        if (cur.text === '(' || cur.text === '[' || cur.text === '{') {
          const close = matchClose[i] ?? -1;
          if (close === -1 || close >= closeBrace) return false;
          i = close + 1;
          continue;
        }
        if (cur.text === ',') {
          i++;
          break;
        }
      }
      i++;
    }
  }
  return false;
}

const GENERIC_ABORT_PUNCTS = new Set<string>([
  ';',
  '{',
  '}',
  '&&',
  '||',
  '??',
  '==',
  '!=',
  '<=',
  '>=',
  '=',
  '+',
  '-',
  '*',
  '/',
  '%',
  '^',
  '~',
  '!',
  '?',
  ':',
]);

function skipGenericArgsBeforeCall(
  tokens: readonly JsToken[],
  start: number,
  hi: number,
  cache: Int32Array
): number {
  const cached = cache[start];
  if (cached !== undefined && cached !== -2) {
    return cached < hi ? cached : -1;
  }
  const openStack: number[] = [];
  for (let j = start; j < hi; j++) {
    const t = tokens[j]!;
    if (t.kind === 'punct') {
      if (t.text === '<') {
        openStack.push(j);
      } else if (t.text === '>') {
        openStack.pop();
        if (openStack.length === 0) {
          const res =
            j + 1 < hi && tokens[j + 1]!.kind === 'punct' && tokens[j + 1]!.text === '('
              ? j + 1
              : -1;
          cache[start] = res;
          return res;
        }
      } else if (GENERIC_ABORT_PUNCTS.has(t.text)) {
        for (const openIdx of openStack) cache[openIdx] = -1;
        return -1;
      }
    }
  }
  for (const openIdx of openStack) cache[openIdx] = -1;
  return -1;
}

function isCallLikeMemberSuffix(
  tokens: readonly JsToken[],
  afterIdx: number,
  genericCache: Int32Array
): boolean {
  const after = tokens[afterIdx];
  const after2 = tokens[afterIdx + 1];
  if (after === undefined) return false;
  if (after.kind === 'punct' && after.text === '(') return true;
  if (after.kind === 'punct' && after.text === '?.' && after2?.kind === 'punct' && after2.text === '(') {
    return true;
  }
  if (
    after.kind === 'punct' &&
    after.text === '<' &&
    skipGenericArgsBeforeCall(tokens, afterIdx, tokens.length, genericCache) !== -1
  ) {
    return true;
  }
  if (
    isMemberSep(after) &&
    after2?.kind === 'ident' &&
    (after2.text === 'call' || after2.text === 'apply' || after2.text === 'bind')
  ) {
    return true;
  }
  if (
    after.kind === 'punct' &&
    after.text === '[' &&
    after2?.kind === 'str' &&
    (after2.text === 'call' || after2.text === 'apply' || after2.text === 'bind') &&
    tokens[afterIdx + 2]?.kind === 'punct' &&
    tokens[afterIdx + 2]!.text === ']'
  ) {
    return true;
  }
  return false;
}

const COMPOUND_DELIM_PUNCTS = new Set<string>([',', '?', ':', '||', '&&', '??']);

function isDynamicDeleteOperandTokens(
  tokens: readonly JsToken[],
  start: number,
  matchClose: Int32Array,
  genericCache: Int32Array
): boolean {
  const worklist: Array<readonly [number, number]> = [[start, tokens.length]];
  while (worklist.length > 0) {
    const [lo, hi] = worklist.pop()!;
    let i = lo;
    let lastKind: 'none' | 'ident' | 'group' | 'bracket' = 'none';
    let firstGroupStart = -1;
    let firstGroupClose = -1;
    let onlyFirstGroup = false;
    while (i < hi) {
      const t = tokens[i]!;
      if (lastKind === 'none' && t.kind === 'ident' && t.text === 'new') {
        i++;
        continue;
      }
      if (t.kind === 'punct' && t.text === '(') {
        const close = matchClose[i] ?? -1;
        if (close === -1 || close >= hi) break;
        if (lastKind === 'none') {
          firstGroupStart = i;
          firstGroupClose = close;
          onlyFirstGroup = true;
        } else {
          onlyFirstGroup = false;
        }
        i = close + 1;
        lastKind = 'group';
      } else if (t.kind === 'punct' && t.text === '{' && lastKind === 'none') {
        const close = matchClose[i] ?? -1;
        if (close === -1 || close >= hi) break;
        i = close + 1;
        lastKind = 'group';
        onlyFirstGroup = false;
      } else if (t.kind === 'punct' && t.text === '[') {
        const close = matchClose[i] ?? -1;
        if (close === -1 || close >= hi) break;
        i = close + 1;
        lastKind = lastKind === 'none' ? 'group' : 'bracket';
        onlyFirstGroup = false;
      } else if (isMemberSep(t)) {
        if (lastKind === 'none' || i + 1 >= hi) break;
        const next = tokens[i + 1]!;
        if (next.kind === 'punct' && next.text === '[') {
          const close = matchClose[i + 1] ?? -1;
          if (close === -1 || close >= hi) break;
          i = close + 1;
          lastKind = 'bracket';
          onlyFirstGroup = false;
        } else if (next.kind === 'punct' && next.text === '(') {
          const close = matchClose[i + 1] ?? -1;
          if (close === -1 || close >= hi) break;
          i = close + 1;
          lastKind = 'group';
          onlyFirstGroup = false;
        } else if (next.kind === 'ident') {
          i += 2;
          lastKind = 'ident';
          onlyFirstGroup = false;
        } else {
          break;
        }
      } else if (t.kind === 'punct' && t.text === '<' && lastKind !== 'none') {
        const afterGeneric = skipGenericArgsBeforeCall(tokens, i, hi, genericCache);
        if (afterGeneric === -1) break;
        const close = matchClose[afterGeneric] ?? -1;
        if (close === -1 || close >= hi) break;
        i = close + 1;
        lastKind = 'group';
        onlyFirstGroup = false;
      } else if (t.kind === 'punct' && t.text === '!' && lastKind !== 'none') {
        i++;
      } else if (lastKind === 'none' && t.kind === 'ident') {
        i++;
        lastKind = 'ident';
      } else {
        break;
      }
    }
    if (lastKind === 'bracket') return true;
    if (onlyFirstGroup && firstGroupStart !== -1 && firstGroupClose > firstGroupStart + 1) {
      let segStart = firstGroupStart + 1;
      let j = segStart;
      while (j < firstGroupClose) {
        const tj = tokens[j]!;
        if (tj.kind === 'punct') {
          if (tj.text === '(' || tj.text === '[' || tj.text === '{') {
            const close = matchClose[j] ?? -1;
            if (close === -1 || close >= firstGroupClose) break;
            j = close + 1;
            continue;
          }
          if (COMPOUND_DELIM_PUNCTS.has(tj.text)) {
            if (j > segStart) worklist.push([segStart, j]);
            segStart = j + 1;
          }
        }
        j++;
      }
      if (firstGroupClose > segStart) {
        worklist.push([segStart, firstGroupClose]);
      }
    }
  }
  return false;
}

const STMT_START_KEYWORDS = new Set<string>([
  'export',
  'import',
  'function',
  'const',
  'let',
  'var',
  'class',
  'interface',
  'type',
  'return',
  'if',
  'for',
  'while',
  'switch',
  'try',
  'throw',
  'delete',
]);

function skipTypeAliasDecl(
  tokens: readonly JsToken[],
  typeIdx: number,
  matchClose: Int32Array
): number {
  const prev = tokens[typeIdx - 1];
  if (
    isMemberSep(prev) ||
    (prev?.kind === 'ident' &&
      (prev.text === 'const' || prev.text === 'let' || prev.text === 'var' || prev.text === 'import'))
  ) {
    return -1;
  }
  let k = typeIdx + 1;
  if (k >= tokens.length || tokens[k]!.kind !== 'ident') return -1;
  k++;
  if (k < tokens.length && tokens[k]!.kind === 'punct' && tokens[k]!.text === '<') {
    let depth = 0;
    while (k < tokens.length) {
      const tk = tokens[k]!;
      if (tk.kind === 'punct' && tk.text === '<') depth++;
      else if (tk.kind === 'punct' && tk.text === '>') {
        depth--;
        if (depth === 0) {
          k++;
          break;
        }
      } else if (tk.kind === 'punct' && (tk.text === ';' || tk.text === '{' || tk.text === '}')) {
        return -1;
      }
      k++;
    }
  }
  if (k >= tokens.length || tokens[k]!.kind !== 'punct' || tokens[k]!.text !== '=') return -1;
  k++;
  while (k < tokens.length) {
    const tk = tokens[k]!;
    if (tk.kind === 'punct') {
      if (tk.text === '(' || tk.text === '[' || tk.text === '{') {
        const close = matchClose[k] ?? -1;
        if (close === -1) return k;
        k = close + 1;
        continue;
      }
      if (tk.text === ';') return k;
    } else if (tk.kind === 'ident' && STMT_START_KEYWORDS.has(tk.text)) {
      return k - 1;
    }
    k++;
  }
  return k - 1;
}

function collectBindingPatternNames(
  tokens: readonly JsToken[],
  lo: number,
  hi: number,
  matchClose: Int32Array,
  names: string[]
): void {
  const stack: Array<readonly [number, number, 'list' | 'obj']> = [[lo, hi, 'list']];
  while (stack.length > 0) {
    const [start, end, mode] = stack.pop()!;
    let i = start;
    while (i < end) {
      const t = tokens[i]!;
      if (t.kind === 'punct' && t.text === '.' && tokens[i + 1]?.text === '.' && tokens[i + 2]?.text === '.') {
        i += 3;
        continue;
      }
      if (mode === 'obj') {
        if (t.kind === 'ident' || t.kind === 'str' || (t.kind === 'punct' && t.text === '[')) {
          let afterKey = i + 1;
          if (t.kind === 'punct' && t.text === '[') {
            const close = matchClose[i] ?? -1;
            if (close === -1 || close >= end) break;
            afterKey = close + 1;
          }
          if (afterKey < end && tokens[afterKey]!.kind === 'punct' && tokens[afterKey]!.text === ':') {
            const valIdx = afterKey + 1;
            if (valIdx < end) {
              const vt = tokens[valIdx]!;
              if (vt.kind === 'ident') {
                names.push(vt.text);
              } else if (vt.kind === 'punct' && (vt.text === '{' || vt.text === '[')) {
                const close = matchClose[valIdx] ?? -1;
                if (close !== -1 && close < end) {
                  stack.push([valIdx + 1, close, vt.text === '{' ? 'obj' : 'list']);
                }
              }
            }
          } else if (t.kind === 'ident') {
            names.push(t.text);
          }
        }
      } else {
        if (t.kind === 'ident') {
          names.push(t.text);
        } else if (t.kind === 'punct' && (t.text === '{' || t.text === '[')) {
          const close = matchClose[i] ?? -1;
          if (close !== -1 && close < end) {
            stack.push([i + 1, close, t.text === '{' ? 'obj' : 'list']);
          }
        }
      }
      while (i < end) {
        const cur = tokens[i]!;
        if (cur.kind === 'punct') {
          if (cur.text === '(' || cur.text === '[' || cur.text === '{') {
            const close = matchClose[i] ?? -1;
            if (close === -1 || close >= end) {
              i = end;
              break;
            }
            i = close + 1;
            continue;
          }
          if (cur.text === ',') {
            i++;
            break;
          }
        }
        i++;
      }
    }
  }
}

function collectParamNames(
  tokens: readonly JsToken[],
  openParen: number,
  closeParen: number,
  matchClose: Int32Array
): string[] {
  const names: string[] = [];
  collectBindingPatternNames(tokens, openParen + 1, closeParen, matchClose, names);
  return names;
}

const NON_PARAM_HEADER_KEYWORDS = new Set<string>(['if', 'while', 'for', 'switch', 'with']);

const FN_DECL_PREFIX_KEYWORDS = new Set<string>([
  'function',
  'async',
  'get',
  'set',
  'static',
  'public',
  'private',
  'protected',
  'override',
  'abstract',
  'export',
  'default',
]);

function classifyParamParen(
  tokens: readonly JsToken[],
  openParen: number,
  genericOpenCache: Int32Array
): 'none' | 'decl' | 'arrow' {
  let p = openParen - 1;
  if (p >= 0 && tokens[p]!.kind === 'punct' && tokens[p]!.text === '>') {
    const cached = genericOpenCache[p]!;
    if (cached !== -2) {
      if (cached === -1) return 'none';
      p = cached - 1;
    } else {
      const closeStack: number[] = [];
      let matched = -1;
      for (let j = p; j >= 0; j--) {
        const tk = tokens[j]!;
        if (tk.kind === 'punct') {
          if (tk.text === '>') {
            closeStack.push(j);
          } else if (tk.text === '<') {
            const closeIdx = closeStack.pop();
            if (closeIdx !== undefined && closeStack.length === 0) {
              matched = j;
              genericOpenCache[p] = j;
              break;
            }
          } else if (
            tk.text === '(' ||
            tk.text === ')' ||
            tk.text === '[' ||
            tk.text === ']' ||
            GENERIC_ABORT_PUNCTS.has(tk.text)
          ) {
            break;
          }
        }
      }
      if (matched === -1) {
        for (const closeIdx of closeStack) genericOpenCache[closeIdx] = -1;
        return 'none';
      }
      p = matched - 1;
    }
  }
  const prev = p >= 0 ? tokens[p] : undefined;
  if (prev === undefined) return 'arrow';
  if (prev.kind === 'ident') {
    if (NON_PARAM_HEADER_KEYWORDS.has(prev.text)) return 'none';
    if (prev.text === 'function' || prev.text === 'catch' || prev.text === 'async') return 'decl';
    const prev2 = p - 1 >= 0 ? tokens[p - 1] : undefined;
    if (
      prev2 === undefined ||
      (prev2.kind === 'ident' && FN_DECL_PREFIX_KEYWORDS.has(prev2.text)) ||
      (prev2.kind === 'punct' &&
        (prev2.text === '{' || prev2.text === '}' || prev2.text === ';' || prev2.text === ',' || prev2.text === '*'))
    ) {
      return 'decl';
    }
    return 'none';
  }
  return 'arrow';
}

function isShadowedGlobalObjectReceiver(
  tokens: readonly JsToken[],
  endExclusive: number,
  activeAliases: ReadonlyMap<string, AliasKind>
): boolean {
  if (activeAliases.get('Object') !== 'shadowed') return false;
  let hi = endExclusive;
  while (hi > 0 && tokens[hi - 1]!.kind === 'punct' && tokens[hi - 1]!.text === '!') hi--;
  if (hi <= 0) return false;
  const last = tokens[hi - 1]!;
  if (last.kind === 'ident' && last.text === 'Object') {
    return !(hi >= 2 && isMemberSep(tokens[hi - 2]));
  }
  if (
    last.kind === 'ident' &&
    last.text === 'prototype' &&
    hi >= 3 &&
    isMemberSep(tokens[hi - 2]) &&
    tokens[hi - 3]!.kind === 'ident' &&
    tokens[hi - 3]!.text === 'Object'
  ) {
    return !(hi >= 4 && isMemberSep(tokens[hi - 4]));
  }
  return false;
}

function canPrecedeComputedMember(prev: JsToken | undefined): boolean {
  if (prev === undefined) return false;
  if (prev.kind === 'ident') return !REGEX_PREV_KEYWORDS.has(prev.text);
  return (
    prev.kind === 'punct' &&
    (prev.text === ')' || prev.text === ']' || prev.text === '}' || prev.text === '?.')
  );
}

function scanTokenInvariants(
  source: string,
  checkDynamicDelete: boolean,
  allowReflectDelete: boolean
): { readonly dynamicDelete: boolean; readonly legacyHasOwn: boolean } {
  const mayHaveDelete = checkDynamicDelete && source.includes('delete');
  const mayHaveHasOwn = source.includes('hasOwnProperty');
  if (!mayHaveDelete && !mayHaveHasOwn) {
    return { dynamicDelete: false, legacyHasOwn: false };
  }

  const tokens = tokenizeJsTs(source);
  const { matchClose, matchOpen } = buildTokenMatchTables(tokens);
  const nextDelim = buildNextDelimTable(tokens, matchClose, matchOpen);
  const genericCache = new Int32Array(tokens.length).fill(-2);
  const genericOpenCache = new Int32Array(tokens.length).fill(-2);

  const activeAliases = new Map<string, AliasKind>([['Reflect', 'reflect']]);
  const scopeUndoStack: Array<Array<readonly [string, AliasKind | undefined]>> = [[]];
  const paramShadowsAtBrace = new Map<number, string[]>();
  const exprScopeStarts = new Map<number, { readonly params: string[]; readonly end: number }>();
  const exprScopeEndCounts = new Map<number, number>();

  const popScope = (): void => {
    if (scopeUndoStack.length > 1) {
      const undo = scopeUndoStack.pop()!;
      for (let u = undo.length - 1; u >= 0; u--) {
        const [name, prevKind] = undo[u]!;
        if (prevKind === undefined) activeAliases.delete(name);
        else activeAliases.set(name, prevKind);
      }
    }
  };

  let noArrowTargetBefore = -1;
  let noDeclTargetBefore = -1;

  const findFnBodyTarget = (
    closeParen: number,
    allowBlockWithoutArrow: boolean
  ): { readonly kind: 'brace' | 'expr'; readonly idx: number } | null => {
    let k = closeParen + 1;
    if (k >= tokens.length) return null;
    if (allowBlockWithoutArrow && tokens[k]!.kind === 'punct' && tokens[k]!.text === '{') {
      return { kind: 'brace', idx: k };
    }
    if (tokens[k]!.kind === 'punct' && tokens[k]!.text === '=>') {
      if (k + 1 >= tokens.length) return null;
      return tokens[k + 1]!.kind === 'punct' && tokens[k + 1]!.text === '{'
        ? { kind: 'brace', idx: k + 1 }
        : { kind: 'expr', idx: k + 1 };
    }
    if (tokens[k]!.kind === 'punct' && tokens[k]!.text === ':') {
      if (allowBlockWithoutArrow ? k < noDeclTargetBefore : k < noArrowTargetBefore) {
        return null;
      }
      k++;
      while (k < tokens.length) {
        const tk = tokens[k]!;
        if (tk.kind === 'punct') {
          if (tk.text === '{') {
            const close = matchClose[k] ?? -1;
            const afterBrace = close !== -1 ? tokens[close + 1] : undefined;
            if (
              afterBrace?.kind === 'punct' &&
              (afterBrace.text === '{' || afterBrace.text === '=>' || afterBrace.text === '|' || afterBrace.text === '&' || afterBrace.text === '[')
            ) {
              k = close + 1;
              continue;
            }
            if (allowBlockWithoutArrow) return { kind: 'brace', idx: k };
            noArrowTargetBefore = Math.max(noArrowTargetBefore, k);
            return null;
          }
          if (tk.text === '=>') {
            if (k + 1 >= tokens.length) return null;
            return tokens[k + 1]!.kind === 'punct' && tokens[k + 1]!.text === '{'
              ? { kind: 'brace', idx: k + 1 }
              : { kind: 'expr', idx: k + 1 };
          }
          if (tk.text === '(' || tk.text === '[') {
            const close = matchClose[k] ?? -1;
            if (close === -1) return null;
            if (
              tk.text === '(' &&
              tokens[close + 1]?.kind === 'punct' &&
              tokens[close + 1]!.text === '=>'
            ) {
              let hasInnerArrow = false;
              let scan = k + 1;
              while (scan < close) {
                const st = tokens[scan]!;
                if (st.kind === 'punct') {
                  if (st.text === '(' || st.text === '[' || st.text === '{') {
                    const innerClose = matchClose[scan] ?? -1;
                    if (innerClose === -1 || innerClose >= close) break;
                    scan = innerClose + 1;
                    continue;
                  }
                  if (st.text === '=>') {
                    hasInnerArrow = true;
                    break;
                  }
                }
                scan++;
              }
              if (!hasInnerArrow) {
                k = close + 2;
                continue;
              }
            }
            k = close + 1;
            continue;
          }
          if (
            tk.text === '?' ||
            tk.text === ':' ||
            tk.text === ';' ||
            tk.text === '=' ||
            tk.text === ',' ||
            tk.text === ')' ||
            tk.text === '}'
          ) {
            if (allowBlockWithoutArrow) noDeclTargetBefore = Math.max(noDeclTargetBefore, k);
            else noArrowTargetBefore = Math.max(noArrowTargetBefore, k);
            return null;
          }
        }
        k++;
      }
      if (allowBlockWithoutArrow) noDeclTargetBefore = tokens.length;
      else noArrowTargetBefore = tokens.length;
    }
    return null;
  };

  const bindAlias = (name: string, kind: AliasKind): void => {
    const top = scopeUndoStack[scopeUndoStack.length - 1]!;
    top.push([name, activeAliases.get(name)]);
    activeAliases.set(name, kind);
  };

  let dynamicDelete = false;
  let legacyHasOwn = false;

  for (let i = 0; i < tokens.length; i++) {
    const closeCount = exprScopeEndCounts.get(i);
    if (closeCount !== undefined) {
      exprScopeEndCounts.delete(i);
      for (let c = 0; c < closeCount; c++) popScope();
    }
    const exprStart = exprScopeStarts.get(i);
    if (exprStart !== undefined) {
      exprScopeStarts.delete(i);
      scopeUndoStack.push([]);
      for (const param of exprStart.params) bindAlias(param, 'shadowed');
      exprScopeEndCounts.set(exprStart.end, (exprScopeEndCounts.get(exprStart.end) ?? 0) + 1);
    }

    const t = tokens[i]!;

    if (t.kind === 'ident' && t.text === 'interface' && !isMemberSep(tokens[i - 1])) {
      let k = i + 1;
      while (k < tokens.length && !(tokens[k]!.kind === 'punct' && (tokens[k]!.text === '{' || tokens[k]!.text === ';'))) {
        k++;
      }
      if (k < tokens.length && tokens[k]!.text === '{' && matchClose[k] !== -1) {
        i = matchClose[k]!;
        continue;
      }
    }

    if (t.kind === 'ident' && t.text === 'type') {
      const endType = skipTypeAliasDecl(tokens, i, matchClose);
      if (endType !== -1) {
        i = endType;
        continue;
      }
    }

    if (t.kind === 'ident' && tokens[i + 1]?.kind === 'punct' && tokens[i + 1]!.text === '=>') {
      const bodyIdx = i + 2;
      if (bodyIdx < tokens.length) {
        if (tokens[bodyIdx]!.kind === 'punct' && tokens[bodyIdx]!.text === '{') {
          paramShadowsAtBrace.set(bodyIdx, [t.text]);
        } else {
          const end = nextDelim[bodyIdx]!;
          if (end > bodyIdx) {
            exprScopeStarts.set(bodyIdx, { params: [t.text], end });
          }
        }
      }
    }

    if (t.kind === 'punct' && t.text === '(' && matchClose[i] !== -1) {
      const parenKind = classifyParamParen(tokens, i, genericOpenCache);
      if (parenKind !== 'none') {
        const close = matchClose[i]!;
        const target = findFnBodyTarget(close, parenKind === 'decl');
        if (target !== null) {
          const params = collectParamNames(tokens, i, close, matchClose);
          if (params.length > 0) {
            if (target.kind === 'brace') {
              paramShadowsAtBrace.set(target.idx, params);
            } else {
              const end = nextDelim[target.idx]!;
              if (end > target.idx) {
                exprScopeStarts.set(target.idx, { params, end });
              }
            }
          }
        }
      }
    }

    if (t.kind === 'punct' && t.text === '{') {
      scopeUndoStack.push([]);
      const params = paramShadowsAtBrace.get(i);
      if (params !== undefined) {
        paramShadowsAtBrace.delete(i);
        for (const param of params) bindAlias(param, 'shadowed');
      }
      const close = matchClose[i] ?? -1;
      if (close !== -1) {
        const eqIdx = skipOptionalTypeAnnotation(tokens, close + 1, nextDelim);
        if (eqIdx < tokens.length && tokens[eqIdx]!.kind === 'punct' && tokens[eqIdx]!.text === '=') {
          const rhsStart = eqIdx + 1;
          const rhsEnd = rhsStart < tokens.length ? nextDelim[rhsStart]! : tokens.length;
          if (rhsEnd > rhsStart) {
            if (
              mayHaveDelete &&
              !allowReflectDelete &&
              !dynamicDelete &&
              isReflectExpr(tokens, rhsStart, rhsEnd, matchClose, activeAliases) &&
              destructuringContainsPropertyKey(tokens, i, close, matchClose, 'deleteProperty')
            ) {
              dynamicDelete = true;
            }
            if (
              mayHaveHasOwn &&
              !legacyHasOwn &&
              isObjectProtoExpr(tokens, rhsStart, rhsEnd, matchClose, activeAliases, true) &&
              destructuringContainsPropertyKey(tokens, i, close, matchClose, 'hasOwnProperty')
            ) {
              legacyHasOwn = true;
            }
          }
        }
      }
      continue;
    }

    if (t.kind === 'punct' && t.text === '}') {
      popScope();
      continue;
    }

    if (t.kind === 'ident' && !isMemberSep(tokens[i - 1])) {
      const eqIdx = skipOptionalTypeAnnotation(tokens, i + 1, nextDelim);
      if (eqIdx < tokens.length && tokens[eqIdx]!.kind === 'punct' && tokens[eqIdx]!.text === '=') {
        const rhsStart = eqIdx + 1;
        const rhsEnd = rhsStart < tokens.length ? nextDelim[rhsStart]! : tokens.length;
        if (rhsEnd > rhsStart) {
          if (isReflectExpr(tokens, rhsStart, rhsEnd, matchClose, activeAliases)) {
            bindAlias(t.text, 'reflect');
          } else if (isObjectProtoExpr(tokens, rhsStart, rhsEnd, matchClose, activeAliases, false)) {
            bindAlias(t.text, 'proto');
          } else if (isDetachedHasOwnExpr(tokens, rhsStart, rhsEnd, matchClose, activeAliases)) {
            bindAlias(t.text, 'hasOwnFn');
          } else if (activeAliases.has(t.text)) {
            bindAlias(t.text, 'shadowed');
          }
        }
      }
    }

    if (mayHaveHasOwn && !legacyHasOwn && t.kind === 'ident' && activeAliases.get(t.text) === 'hasOwnFn') {
      if (!isMemberSep(tokens[i - 1]) && isCallLikeMemberSuffix(tokens, i + 1, genericCache)) {
        legacyHasOwn = true;
      }
    }

    if (mayHaveDelete && !dynamicDelete && t.kind === 'ident' && t.text === 'delete') {
      const prev = tokens[i - 1];
      const next = tokens[i + 1];
      if (!isMemberSep(prev) && !(next?.kind === 'punct' && next.text === ':')) {
        let isMethodDef = false;
        if (next?.kind === 'punct' && next.text === '(') {
          const close = matchClose[i + 1] ?? -1;
          const after = close !== -1 ? tokens[close + 1] : undefined;
          if (after?.kind === 'punct' && (after.text === '{' || after.text === ':')) {
            isMethodDef = true;
          }
        }
        if (
          !isMethodDef &&
          isDynamicDeleteOperandTokens(tokens, i + 1, matchClose, genericCache)
        ) {
          dynamicDelete = true;
        }
      }
    }

    if (mayHaveDelete && !allowReflectDelete && !dynamicDelete) {
      if (isMemberSep(t)) {
        const next = tokens[i + 1];
        const isDeleteProp =
          (next?.kind === 'ident' && next.text === 'deleteProperty') ||
          (next?.kind === 'punct' &&
            next.text === '[' &&
            tokens[i + 2]?.kind === 'str' &&
            tokens[i + 2]!.text === 'deleteProperty' &&
            tokens[i + 3]?.kind === 'punct' &&
            tokens[i + 3]!.text === ']');
        if (
          isDeleteProp &&
          receiverEndsWithReflect(tokens, i, matchOpen, matchClose, activeAliases)
        ) {
          dynamicDelete = true;
        }
      } else if (
        t.kind === 'punct' &&
        t.text === '[' &&
        tokens[i + 1]?.kind === 'str' &&
        tokens[i + 1]!.text === 'deleteProperty' &&
        tokens[i + 2]?.kind === 'punct' &&
        tokens[i + 2]!.text === ']' &&
        receiverEndsWithReflect(tokens, i, matchOpen, matchClose, activeAliases)
      ) {
        dynamicDelete = true;
      }
    }

    if (mayHaveHasOwn && !legacyHasOwn) {
      if (isMemberSep(t) && tokens[i + 1]?.kind === 'ident' && tokens[i + 1]!.text === 'hasOwnProperty') {
        if (!isShadowedGlobalObjectReceiver(tokens, i, activeAliases)) {
          const isCallLike = isCallLikeMemberSuffix(tokens, i + 2, genericCache);
          const isProtoReceiver = receiverEndsWithObjectProto(
            tokens,
            i,
            matchOpen,
            matchClose,
            activeAliases
          );
          if (isCallLike || isProtoReceiver) {
            legacyHasOwn = true;
          }
        }
      } else if (
        t.kind === 'punct' &&
        t.text === '[' &&
        tokens[i + 1]?.kind === 'str' &&
        tokens[i + 1]!.text === 'hasOwnProperty' &&
        tokens[i + 2]?.kind === 'punct' &&
        tokens[i + 2]!.text === ']' &&
        canPrecedeComputedMember(tokens[i - 1])
      ) {
        const receiverEnd = tokens[i - 1]?.kind === 'punct' && tokens[i - 1]!.text === '?.' ? i - 1 : i;
        if (!isShadowedGlobalObjectReceiver(tokens, receiverEnd, activeAliases)) {
          const isCallLike = isCallLikeMemberSuffix(tokens, i + 3, genericCache);
          const isProtoReceiver = receiverEndsWithObjectProto(
            tokens,
            receiverEnd,
            matchOpen,
            matchClose,
            activeAliases
          );
          if (isCallLike || isProtoReceiver) {
            legacyHasOwn = true;
          }
        }
      }
    }

    if ((!mayHaveDelete || dynamicDelete) && (!mayHaveHasOwn || legacyHasOwn)) {
      break;
    }
  }

  return { dynamicDelete, legacyHasOwn };
}

export function checkV5InvariantsInSource(
  relPath: string,
  source: string,
  options: { readonly checkPortableNodeImport?: boolean } = {}
): V5Violation[] {
  const violations: V5Violation[] = [];
  const normalized = relPath.replaceAll('\\', '/');
  const isTestPath =
    normalized.includes('/__tests__/') || /\.(?:test|spec)\.[^/]+$/.test(normalized);
  if (isTestPath) {
    const basename = path.posix.basename(normalized);
    const markerMatch = WORKFLOW_TEST_NAME_RE.exec(basename);
    if (markerMatch !== null) {
      violations.push({
        rule: 'workflow-test-name',
        file: normalized,
        detail: `Test filename contains workflow marker "${markerMatch[0].replace(/^[-_.]+|[-_.]+$/g, '')}"; rename to a durable behavior-first name.`,
      });
    }
  }

  if (!isTestPath && DEPRECATED_TAG_RE.test(source)) {
    violations.push({
      rule: 'no-deprecated-tag',
      file: normalized,
      detail: 'Found @deprecated tag in owned v5 source',
    });
  }

  if (DEPRECATED_DISABLE_RE.test(source)) {
    violations.push({
      rule: 'no-deprecated-disable',
      file: normalized,
      detail: 'Found no-deprecated lint suppression comment',
    });
  }

  if (
    !isTestPath &&
    !SYMBOL_FOR_OWNER_ALLOWLIST.some((prefix) => normalized.startsWith(prefix))
  ) {
    const accesses = findSymbolForAccesses(source);
    if (accesses.length > 0) {
      violations.push({
        rule: 'symbol-for-owner',
        file: normalized,
        detail: `Inline ${accesses[0]} outside canonical Symbol.for owner allowlist`,
      });
    }
  }

  const checkPortable =
    options.checkPortableNodeImport === true &&
    !isTestPath &&
    !NODE_IMPORT_EXCEPTIONS.has(normalized);
  const isNonTest = !isTestPath;
  const needsMasked =
    checkPortable ||
    source.includes('registerArg') ||
    source.includes('registerId') ||
    PHASE3_BOUNDARY_RE.test(source);
  const masked =
    isNonTest && needsMasked
      ? maskSourcePreservingOffsets(source, checkPortable)
      : undefined;

  if (checkPortable && masked !== undefined) {
    const nodeMatch = findNodeBuiltinImportInDist(source);
    if (nodeMatch !== null) {
      violations.push({
        rule: 'l1-node-import',
        file: normalized,
        detail: `Portable package must not import Node built-ins: ${nodeMatch}`,
      });
    } else if (hasUnguardedProcessAccess(masked.codeOnly, masked.commentsStripped)) {
      violations.push({
        rule: 'l1-node-import',
        file: normalized,
        detail: 'Portable package accesses process.* without a typeof process !== "undefined" guard',
      });
    }
  }

  if (masked !== undefined) {
    const stripped = masked.codeOnly;
    if (!DEADLINE_RAW_ALLOW.has(normalized) && DEADLINE_RAW_REGISTER_RE.test(stripped)) {
      violations.push({
        rule: 'deadline-raw-register',
        file: normalized,
        detail:
          'Production code must call tryRegisterArg(...) and handle -1; registerArg/registerId throw RangeError at capacity.',
      });
    }
    const phase3Match = PHASE3_BOUNDARY_RE.exec(stripped);
    if (phase3Match !== null) {
      violations.push({
        rule: 'phase3-boundary',
        file: normalized,
        detail: `Phase 3 analytics/anomaly symbol "${phase3Match[0]}" is out of scope.`,
      });
    }
  }

  if (isNonTest && !isTestPath) {
    const checkDynamicDelete = HOT_PATH_NO_DYNAMIC_DELETE_PREFIXES.some((prefix) =>
      normalized.startsWith(prefix)
    );
    const tokenCheck = scanTokenInvariants(
      source,
      checkDynamicDelete,
      REFLECT_DELETE_ALLOW.has(normalized)
    );
    if (tokenCheck.dynamicDelete) {
      violations.push({
        rule: 'no-dynamic-delete-hotpath',
        file: normalized,
        detail:
          'Dynamic property delete (delete obj[key] / Reflect.deleteProperty) triggers V8 dictionary-mode transitions in hot-path packages; use Map or explicit reset.',
      });
    }
    if (tokenCheck.legacyHasOwn) {
      violations.push({
        rule: 'no-hasown-legacy',
        file: normalized,
        detail:
          'Use ES2022 Object.hasOwn(obj, key) instead of legacy hasOwnProperty.call/apply(...).',
      });
    }
  }

  return violations;
}

function collectSourceFiles(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '.turbo' ||
      entry.name === '.next' ||
      entry.name === 'coverage'
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (/\.(?:ts|mts|js|mjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
}

function collectDistFiles(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectDistFiles(full, out);
    } else if (entry.isFile() && /\.(?:js|mjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
}

function findNodeBuiltinImportInDist(source: string): string | null {
  const tokens = tokenizeJsTs(source);
  for (let i = 0; i < tokens.length; i++) {
    const tk = tokens[i]!;
    if (tk.kind !== 'ident') continue;
    if (isMemberSep(tokens[i - 1])) continue;
    if (tk.text === 'from') {
      const spec = tokens[i + 1];
      if (spec?.kind === 'str' && NODE_BUILTIN_SPEC_RE.test(spec.text)) {
        return `from "${spec.text}"`;
      }
      continue;
    }
    if (tk.text === 'import') {
      const next = tokens[i + 1];
      if (next?.kind === 'str' && NODE_BUILTIN_SPEC_RE.test(next.text)) {
        return `import "${next.text}"`;
      }
      const spec = tokens[i + 2];
      if (
        next?.kind === 'punct' &&
        next.text === '(' &&
        spec?.kind === 'str' &&
        NODE_BUILTIN_SPEC_RE.test(spec.text)
      ) {
        return `import("${spec.text}")`;
      }
      continue;
    }
    if (tk.text === 'require') {
      const next = tokens[i + 1];
      const spec = tokens[i + 2];
      if (
        next?.kind === 'punct' &&
        next.text === '(' &&
        spec?.kind === 'str' &&
        NODE_BUILTIN_SPEC_RE.test(spec.text)
      ) {
        return `require("${spec.text}")`;
      }
    }
  }
  return null;
}

function extractRelativeDistImports(source: string): string[] {
  const tokens = tokenizeJsTs(source);
  const specifiers: string[] = [];
  const pushIfRelative = (spec: string): void => {
    if (spec.startsWith('./') || spec.startsWith('../')) {
      specifiers.push(spec);
    }
  };
  for (let i = 0; i < tokens.length; i++) {
    const tk = tokens[i]!;
    if (tk.kind !== 'ident') continue;
    if (isMemberSep(tokens[i - 1])) continue;
    if (tk.text === 'from') {
      const spec = tokens[i + 1];
      if (spec?.kind === 'str') pushIfRelative(spec.text);
      continue;
    }
    if (tk.text === 'import') {
      const next = tokens[i + 1];
      if (next?.kind === 'str') {
        pushIfRelative(next.text);
        continue;
      }
      const spec = tokens[i + 2];
      if (next?.kind === 'punct' && next.text === '(' && spec?.kind === 'str') {
        pushIfRelative(spec.text);
      }
      continue;
    }
    if (tk.text === 'require') {
      const next = tokens[i + 1];
      const spec = tokens[i + 2];
      if (next?.kind === 'punct' && next.text === '(' && spec?.kind === 'str') {
        pushIfRelative(spec.text);
      }
    }
  }
  return specifiers;
}

function getOwningDistDir(absFile: string): string | null {
  const parts = absFile.split(path.sep);
  const idx = parts.lastIndexOf('dist');
  if (idx === -1) return null;
  return parts.slice(0, idx + 1).join(path.sep);
}

function resolveRelativeDistChunk(fromFile: string, specifier: string, owningDistDir: string): string | null {
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = /\.(?:js|mjs)$/.test(base) ? [base] : [`${base}.js`, `${base}.mjs`];
  for (const candidate of candidates) {
    if (candidate.startsWith(owningDistDir + path.sep) && existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function scanDistForNodeImports(
  repoRoot: string,
  portableDirs: readonly string[] = PORTABLE_DIRS,
  portableDistFiles: readonly string[] = PORTABLE_DIST_FILES
): V5Violation[] {
  const pkgRoots = new Set<string>();
  for (const dir of portableDirs) {
    pkgRoots.add(dir.replace(/\/src(?:\/.*)?$/, ''));
  }

  const candidateFiles = new Set<string>();
  const contentCache = new Map<string, string>();
  for (const pkgRoot of pkgRoots) {
    const distDir = path.join(repoRoot, pkgRoot, 'dist');
    if (!existsSync(distDir)) continue;
    const files: string[] = [];
    collectDistFiles(distDir, files);
    for (const abs of files) {
      candidateFiles.add(abs);
    }
  }

  const entryWorklist: string[] = [];
  for (const relFile of portableDistFiles) {
    const abs = path.resolve(repoRoot, relFile);
    if (existsSync(abs)) {
      entryWorklist.push(abs);
    }
  }
  const visitedChunks = new Set<string>();
  while (entryWorklist.length > 0) {
    const current = entryWorklist.pop()!;
    if (visitedChunks.has(current)) continue;
    visitedChunks.add(current);
    candidateFiles.add(current);
    const owningDistDir = getOwningDistDir(current);
    if (owningDistDir === null) continue;
    const content = contentCache.get(current) ?? readFileSync(current, 'utf8');
    contentCache.set(current, content);
    for (const spec of extractRelativeDistImports(content)) {
      const target = resolveRelativeDistChunk(current, spec, owningDistDir);
      if (target !== null && !visitedChunks.has(target)) {
        entryWorklist.push(target);
      }
    }
  }

  const violations: V5Violation[] = [];
  for (const abs of [...candidateFiles].sort()) {
    const rel = path.relative(repoRoot, abs).replaceAll('\\', '/');
    if (
      DIST_NODE_IMPORT_EXCEPTIONS.has(rel) ||
      DIST_NODE_IMPORT_EXCEPTION_PREFIXES.some((prefix) => rel.startsWith(prefix))
    ) {
      continue;
    }
    const content = contentCache.get(abs) ?? readFileSync(abs, 'utf8');
    const nodeMatch = findNodeBuiltinImportInDist(content);
    if (nodeMatch !== null) {
      violations.push({
        rule: 'l1-dist-node-import',
        file: rel,
        detail: `Portable built artifact must not import Node built-ins: ${nodeMatch}`,
      });
    }
  }
  return violations;
}

function matchSymbolForAt(
  tokens: readonly JsToken[],
  index: number
): { readonly label: string; readonly key: string | undefined } | null {
  const sym = tokens[index]!;
  if (sym.kind !== 'ident' || sym.text !== 'Symbol') return null;
  if (isMemberSep(tokens[index - 1])) {
    const owner = tokens[index - 2];
    if (owner?.kind !== 'ident' || owner.text !== 'globalThis') return null;
  }

  let cursor = index + 1;
  const sep = tokens[cursor];
  if (isMemberSep(sep) && tokens[cursor + 1]?.kind === 'ident' && tokens[cursor + 1]?.text === 'for') {
    cursor += 2;
  } else if (
    sep?.kind === 'punct' &&
    sep.text === '?.' &&
    tokens[cursor + 1]?.kind === 'punct' &&
    tokens[cursor + 1]?.text === '['
  ) {
    const keyTok = tokens[cursor + 2];
    const closeBracket = tokens[cursor + 3];
    if (keyTok?.kind !== 'str' || keyTok.text !== 'for' || closeBracket?.kind !== 'punct' || closeBracket.text !== ']') {
      return null;
    }
    cursor += 4;
  } else if (sep?.kind === 'punct' && sep.text === '[') {
    const keyTok = tokens[cursor + 1];
    const closeBracket = tokens[cursor + 2];
    if (keyTok?.kind !== 'str' || keyTok.text !== 'for' || closeBracket?.kind !== 'punct' || closeBracket.text !== ']') {
      return null;
    }
    cursor += 3;
  } else {
    return null;
  }

  const open = tokens[cursor];
  const arg = tokens[cursor + 1];
  const close = tokens[cursor + 2];
  if (
    open?.kind === 'punct' &&
    open.text === '(' &&
    arg?.kind === 'str' &&
    arg.text.length > 0 &&
    close?.kind === 'punct' &&
    close.text === ')'
  ) {
    return { label: `Symbol.for('${arg.text}')`, key: arg.text };
  }
  return { label: 'Symbol.for', key: undefined };
}

function findSymbolForAccesses(source: string): string[] {
  if (!source.includes('Symbol') || !source.includes('for')) return [];
  const tokens = tokenizeJsTs(source);
  const accesses: string[] = [];
  for (let i = 0; i + 2 < tokens.length; i++) {
    const hit = matchSymbolForAt(tokens, i);
    if (hit !== null) accesses.push(hit.label);
  }
  return accesses;
}

function extractSymbolForKeys(source: string): string[] {
  if (!source.includes('Symbol') || !source.includes('for')) return [];
  const tokens = tokenizeJsTs(source);
  const keys: string[] = [];
  for (let i = 0; i + 2 < tokens.length; i++) {
    const hit = matchSymbolForAt(tokens, i);
    if (hit?.key !== undefined) keys.push(hit.key);
  }
  return keys;
}

export function findDuplicateSymbolForKeys(
  entries: readonly { readonly file: string; readonly source: string }[],
  allowedDuplicates: ReadonlyMap<string, ReadonlySet<string>> = ALLOWED_DUPLICATE_SYMBOL_FOR_KEYS
): V5Violation[] {
  const keyOwners = new Map<string, Set<string>>();
  for (const entry of entries) {
    const normalized = entry.file.replaceAll('\\', '/');
    for (const key of extractSymbolForKeys(entry.source)) {
      let owners = keyOwners.get(key);
      if (owners === undefined) {
        owners = new Set<string>();
        keyOwners.set(key, owners);
      }
      owners.add(normalized);
    }
  }

  const violations: V5Violation[] = [];
  for (const [key, owners] of keyOwners) {
    if (owners.size <= 1) continue;
    const allowed = allowedDuplicates.get(key);
    const sorted = [...owners].sort();
    if (allowed !== undefined && sorted.every((file) => allowed.has(file))) {
      continue;
    }
    violations.push({
      rule: 'symbol-for-duplicate',
      file: sorted[0]!,
      detail: `Duplicate Symbol.for("${key}") across multiple files: ${sorted.join(', ')}`,
    });
  }
  return violations;
}

function validateGapChecklistMath(repoRoot: string): V5Violation[] {
  const relFile = 'docs/audits/03-gap-checklist.md';
  const absFile = path.join(repoRoot, relFile);
  if (!existsSync(absFile)) return [];
  const md = readFileSync(absFile, 'utf8');
  const lines = md.split('\n');

  const phases = new Map<number, { total: number; open: number; prog: number; done: number }>();
  const priorities = new Map<string, { total: number; open: number; done: number }>();
  let currentPhase = -1;
  let lastGlyph: '☐' | '◐' | '☑' | null = null;

  for (const line of lines) {
    const phaseMatch = /^#\s+Phase\s+(\d+)\b/.exec(line);
    if (phaseMatch) {
      currentPhase = Number(phaseMatch[1]);
      continue;
    }
    const taskMatch = /^###\s+(☐|◐|☑)\s+T\d+/.exec(line);
    if (taskMatch) {
      const glyph = taskMatch[1] as '☐' | '◐' | '☑';
      lastGlyph = glyph;
      if (currentPhase >= 0) {
        let entry = phases.get(currentPhase);
        if (!entry) {
          entry = { total: 0, open: 0, prog: 0, done: 0 };
          phases.set(currentPhase, entry);
        }
        entry.total += 1;
        if (glyph === '☐') entry.open += 1;
        else if (glyph === '◐') entry.prog += 1;
        else entry.done += 1;
      }
      continue;
    }
    if (lastGlyph !== null) {
      const prioMatch = /\*\*Priority:\*\*\s+(P[0-3])\b/.exec(line);
      if (prioMatch) {
        const p = prioMatch[1]!;
        let entry = priorities.get(p);
        if (!entry) {
          entry = { total: 0, open: 0, done: 0 };
          priorities.set(p, entry);
        }
        entry.total += 1;
        if (lastGlyph === '☑') entry.done += 1;
        else entry.open += 1;
        lastGlyph = null;
      }
    }
  }

  const completedIds = new Set<string>();
  for (const line of lines) {
    const doneMatch = /^###\s+☑\s+(T\d+)\b/.exec(line);
    if (doneMatch?.[1]) completedIds.add(doneMatch[1]);
  }

  if (phases.size === 0 && completedIds.size === 0) return [];

  const violations: V5Violation[] = [];
  if (phases.size > 0) {
  let sumTotal = 0;
  let sumOpen = 0;
  let sumProg = 0;
  let sumDone = 0;
  for (const [phaseNo, expected] of phases) {
    sumTotal += expected.total;
    sumOpen += expected.open;
    sumProg += expected.prog;
    sumDone += expected.done;
    const pct = ((expected.done / expected.total) * 100).toFixed(1);
    const rowRe = new RegExp(
      `^\\|\\s*\\*\\*Phase\\s+${String(phaseNo)}\\*\\*\\s*\\|[^|]+\\|\\s*(\\d+)\\s*\\|\\s*(\\d+)\\s*\\|\\s*(\\d+)\\s*\\|\\s*(\\d+)\\s*\\|\\s*([\\d.]+)%\\s*\\|`,
      'm'
    );
    const m = rowRe.exec(md);
    if (m) {
      const actual = `${m[1]}/${m[2]}/${m[3]}/${m[4]} (${m[5]}%)`;
      const want = `${expected.total}/${expected.open}/${expected.prog}/${expected.done} (${pct}%)`;
      if (
        Number(m[1]) !== expected.total ||
        Number(m[2]) !== expected.open ||
        Number(m[3]) !== expected.prog ||
        Number(m[4]) !== expected.done ||
        Number(m[5]).toFixed(1) !== pct
      ) {
        violations.push({
          rule: 'audit-checklist-math',
          file: relFile,
          detail: `Phase ${String(phaseNo)} dashboard mismatch: found ${actual}, expected ${want}.`,
        });
      }
    }
  }

  const totalPct = ((sumDone / sumTotal) * 100).toFixed(1);
  const totalRe =
    /^\|\s*\*\*Total\*\*\s*\|\s*\|\s*\*\*(\d+)\*\*\s*\|\s*\*\*(\d+)\*\*\s*\|\s*\*\*(\d+)\*\*\s*\|\s*\*\*(\d+)\*\*\s*\|\s*\*\*([\d.]+)%\*\*\s*\|/m;
  const tm = totalRe.exec(md);
  if (tm) {
    const actual = `${tm[1]}/${tm[2]}/${tm[3]}/${tm[4]} (${tm[5]}%)`;
    const want = `${sumTotal}/${sumOpen}/${sumProg}/${sumDone} (${totalPct}%)`;
    if (
      Number(tm[1]) !== sumTotal ||
      Number(tm[2]) !== sumOpen ||
      Number(tm[3]) !== sumProg ||
      Number(tm[4]) !== sumDone ||
      Number(tm[5]).toFixed(1) !== totalPct
    ) {
      violations.push({
        rule: 'audit-checklist-math',
        file: relFile,
        detail: `Total dashboard mismatch: found ${actual}, expected ${want}.`,
      });
    }
  }

  for (const p of ['P0', 'P1', 'P2', 'P3']) {
    const expected = priorities.get(p) ?? { total: 0, open: 0, done: 0 };
    const pRe = new RegExp(`\\b${p}\\s*=\\s*(\\d+)\\s*\\(□\\s*(\\d+)\\s*/\\s*☑\\s*(\\d+)\\)`);
    const pm = pRe.exec(md);
    if (pm) {
      if (
        Number(pm[1]) !== expected.total ||
        Number(pm[2]) !== expected.open ||
        Number(pm[3]) !== expected.done
      ) {
        violations.push({
          rule: 'audit-checklist-math',
          file: relFile,
          detail: `Priority ${p} mismatch: found ${pm[1]} (□ ${pm[2]} / ☑ ${pm[3]}), expected ${expected.total} (□ ${expected.open} / ☑ ${expected.done}).`,
        });
      }
    }
  }
  }

  for (const line of lines) {
    const openRe = /still open/gi;
    let openMatch = openRe.exec(line);
    while (openMatch) {
      const before = line.slice(0, openMatch.index);
      const mentioned = before.match(/\bT\d{3}\b/g) ?? [];
      const nearest = mentioned.at(-1);
      if (nearest !== undefined && completedIds.has(nearest)) {
        violations.push({
          rule: 'audit-checklist-math',
          file: relFile,
          detail: `Narrative still calls completed ${nearest} open: ${line.trim()}`,
        });
      }
      openMatch = openRe.exec(line);
    }
  }

  return violations;
}

function headingToRfcGroup(heading: string): string | null {
  const key = heading.trim().toLowerCase();
  const map: Record<string, string> = {
    'release process': 'release-process',
    'request data': 'request-data',
    'class runtime': 'class-runtime',
    'runtime adapters': 'runtime-adapters',
    'developer tooling': 'dev-tooling',
    'framework composition': 'framework-composition',
    scaffolding: 'scaffolding',
    documentation: 'documentation',
    'ecosystem interoperability': 'ecosystem-interop',
    'repository tooling': 'repo-tooling',
  };
  return map[key] ?? null;
}

function validateRfcIndexCounts(repoRoot: string): V5Violation[] {
  const relFile = 'docs/RFC/INDEX.md';
  const absFile = path.join(repoRoot, relFile);
  if (!existsSync(absFile)) return [];
  const md = readFileSync(absFile, 'utf8');
  const lines = md.split('\n');

  const glance = new Map<string, number>();
  for (const line of lines) {
    const glanceMatch = /^\|\s*\[`([^`]+)\/`\]\([^)]+\)\s*\|[^|]+\|\s*(\d+)\s*\|/.exec(line);
    if (glanceMatch?.[1] && glanceMatch[2]) {
      glance.set(glanceMatch[1], Number(glanceMatch[2]));
    }
  }
  if (glance.size === 0) return [];

  const listed = new Map<string, number>();
  let inCatalogue = false;
  let currentGroup: string | null = null;
  let inTable = false;
  for (const line of lines) {
    if (line.startsWith('## RFC catalogue')) {
      inCatalogue = true;
      continue;
    }
    if (!inCatalogue) continue;
    if (line.startsWith('## ') && !line.startsWith('## RFC catalogue')) break;
    if (line.startsWith('### ')) {
      currentGroup = headingToRfcGroup(line.slice(4));
      inTable = false;
      continue;
    }
    if (currentGroup === null) continue;
    if (/^\|\s*#\s*\|/.test(line)) {
      inTable = true;
      continue;
    }
    if (inTable && /^\|\s*---/.test(line)) continue;
    if (inTable && line.startsWith('|')) {
      listed.set(currentGroup, (listed.get(currentGroup) ?? 0) + 1);
      continue;
    }
    if (inTable && line.trim() === '') inTable = false;
  }

  const violations: V5Violation[] = [];
  for (const [group, expected] of glance) {
    const actual = listed.get(group) ?? 0;
    if (actual !== expected) {
      violations.push({
        rule: 'rfc-index-count',
        file: relFile,
        detail: `Glance count for ${group} is ${String(expected)}, but the catalogue lists ${String(actual)} rows. Update the glance table to match the listed RFC entries.`,
      });
    }
  }
  return violations;
}

const PACKAGE_COUNT_SCAN_ROOTS: readonly string[] = [
  'apps/website/content/docs',
  'docs/engineering/release-handbook.mdx',
];

const PUBLIC_PACKAGE_COUNT_PATTERNS: readonly { readonly re: RegExp; readonly kind: 'public' | 'independent' }[] =
  [
    { re: /(?<!\d)(?<!other )(\d+)\s+public packages/gi, kind: 'public' },
    { re: /(?<!\d)(\d+)\s+publishable packages/gi, kind: 'public' },
    { re: /browse all (?<!\d)(\d+) packages/gi, kind: 'public' },
    { re: /ships (?<!\d)(\d+) packages/gi, kind: 'public' },
    { re: /Dual-publishing (?<!\d)(\d+) packages/gi, kind: 'public' },
    { re: /DocHeroPill>(\d+) packages/gi, kind: 'public' },
    { re: />(\d+) packages</gi, kind: 'public' },
    { re: /Independently-versioned packages:\s*(\d+)/gi, kind: 'independent' },
    { re: /The other (\d+) public packages/gi, kind: 'independent' },
    { re: /(?<!\d)(\d+) independent/gi, kind: 'independent' },
  ];

function collectPackageJsonFiles(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.turbo') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectPackageJsonFiles(full, out);
    } else if (entry.name === 'package.json') {
      out.push(full);
    }
  }
}

function countPublishablePackages(repoRoot: string): number {
  const files: string[] = [];
  collectPackageJsonFiles(path.join(repoRoot, 'packages'), files);
  let count = 0;
  for (const file of files) {
    try {
      const pkg = JSON.parse(readFileSync(file, 'utf8')) as {
        name?: string;
        version?: string;
        private?: boolean;
      };
      if (pkg.private) continue;
      if (!pkg.name || !pkg.version) continue;
      count += 1;
    } catch {
      continue;
    }
  }
  return count;
}

function countFixedGroupPackages(repoRoot: string): number {
  const configPath = path.join(repoRoot, '.changeset/config.json');
  if (!existsSync(configPath)) return 0;
  try {
    const config = JSON.parse(readFileSync(configPath, 'utf8')) as {
      fixed?: readonly (readonly string[])[];
    };
    return config.fixed?.[0]?.length ?? 0;
  } catch {
    return 0;
  }
}

function collectDocScanFiles(repoRoot: string): string[] {
  const files: string[] = [];
  for (const rel of PACKAGE_COUNT_SCAN_ROOTS) {
    const abs = path.join(repoRoot, rel);
    if (!existsSync(abs)) continue;
    if (rel.endsWith('.mdx') || rel.endsWith('.md')) {
      files.push(abs);
      continue;
    }
    const statEntries: string[] = [];
    try {
      collectMdxAndMdFiles(abs, statEntries);
    } catch {
      continue;
    }
    files.push(...statEntries);
  }
  return files;
}

function collectMdxAndMdFiles(absPath: string, out: string[]): void {
  const entries = readdirSync(absPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(absPath, entry.name);
    if (entry.isDirectory()) {
      collectMdxAndMdFiles(full, out);
    } else if (entry.name.endsWith('.mdx') || entry.name.endsWith('.md')) {
      out.push(full);
    }
  }
}

function validatePublicPackageCounts(repoRoot: string): V5Violation[] {
  const publicCount = countPublishablePackages(repoRoot);
  if (publicCount === 0) return [];
  const independentCount = Math.max(publicCount - countFixedGroupPackages(repoRoot), 0);
  const violations: V5Violation[] = [];

  for (const abs of collectDocScanFiles(repoRoot)) {
    const rel = path.relative(repoRoot, abs).replaceAll('\\', '/');
    let source: string;
    try {
      source = readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    for (const { re, kind } of PUBLIC_PACKAGE_COUNT_PATTERNS) {
      re.lastIndex = 0;
      for (const match of source.matchAll(re)) {
        const claimed = Number(match[1]);
        const expected = kind === 'public' ? publicCount : independentCount;
        if (claimed !== expected) {
          violations.push({
            rule: 'public-package-count',
            file: rel,
            detail: `Documented ${kind} package count ${String(claimed)} disagrees with manifests (${String(expected)}). Update the count from packages/**/package.json.`,
          });
        }
      }
    }
  }
  return violations;
}

export function validateRepoV5Invariants(repoRoot: string): V5Violation[] {
  const packagesDir = path.join(repoRoot, 'packages');
  const files: string[] = [];
  collectSourceFiles(packagesDir, files);

  const violations: V5Violation[] = [];
  const symbolScanEntries: { readonly file: string; readonly source: string }[] = [];
  for (const abs of files) {
    const rel = path.relative(repoRoot, abs).replaceAll('\\', '/');
    const isPortable = PORTABLE_DIRS.some((dir) => rel.startsWith(`${dir}/`));
    const content = readFileSync(abs, 'utf8');
    violations.push(
      ...checkV5InvariantsInSource(rel, content, { checkPortableNodeImport: isPortable })
    );
    const isTestPath = rel.includes('/__tests__/') || /\.(?:test|spec)\.[^/]+$/.test(rel);
    if (
      !isTestPath &&
      rel.endsWith('.ts') &&
      !rel.endsWith('.d.ts') &&
      content.includes('Symbol') &&
      content.includes('for')
    ) {
      symbolScanEntries.push({ file: rel, source: content });
    }
  }
  violations.push(...scanDistForNodeImports(repoRoot));
  violations.push(...findDuplicateSymbolForKeys(symbolScanEntries));
  violations.push(...validateGapChecklistMath(repoRoot));
  violations.push(...validateRfcIndexCounts(repoRoot));
  violations.push(...validatePublicPackageCounts(repoRoot));
  return violations;
}

function main(): void {
  const repoRoot = path.resolve(import.meta.dirname, '..');
  const violations = validateRepoV5Invariants(repoRoot);
  if (violations.length > 0) {
    for (const v of violations) {
      console.error(`[${v.rule}] ${v.file}: ${v.detail}`);
    }
    process.exit(1);
  }
  console.log(
    'v5 invariants OK (0 @deprecated, 0 no-deprecated disables, 0 unauthorized/duplicate Symbol.for, L1 source+dist portable purity, 0 hot-path dynamic deletes, 0 legacy hasOwnProperty).'
  );
}

const isEntry =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntry) {
  main();
}
