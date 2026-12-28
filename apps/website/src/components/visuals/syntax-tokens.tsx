import type { ReactNode } from 'react';

type TokenKind =
  | 'plain'
  | 'kw'
  | 'fn'
  | 'str'
  | 'num'
  | 'type'
  | 'prop'
  | 'dec'
  | 'op'
  | 'comment';

interface CodeToken {
  readonly kind: TokenKind;
  readonly text: string;
}

const TOKEN_COLOR: Record<TokenKind, string | undefined> = {
  plain: undefined,
  kw: 'var(--ds-syn-kw)',
  fn: 'var(--ds-syn-fn)',
  str: 'var(--ds-syn-str)',
  num: 'var(--ds-syn-num)',
  type: 'var(--ds-syn-type)',
  prop: 'var(--ds-syn-prop)',
  dec: 'var(--ds-syn-dec)',
  op: 'var(--ds-syn-op)',
  comment: 'var(--ds-syn-comment)',
};

const KEYWORDS = new Set([
  'import',
  'export',
  'from',
  'const',
  'let',
  'var',
  'return',
  'await',
  'async',
  'class',
  'default',
  'true',
  'false',
  'null',
  'undefined',
  'new',
  'readonly',
  'static',
  'private',
  'public',
  'protected',
  'if',
  'else',
  'for',
  'while',
  'switch',
  'case',
  'break',
  'try',
  'catch',
  'finally',
  'throw',
  'interface',
  'type',
  'extends',
  'implements',
  'function',
  'typeof',
  'instanceof',
  'as',
  'is',
  'satisfies',
  'unknown',
  'never',
  'void',
]);

const BUILTIN_TYPES = new Set([
  'Error',
  'Request',
  'Response',
  'Headers',
  'AbortSignal',
  'Promise',
  'Map',
  'Set',
  'URL',
  'Context',
  'Application',
]);

const TS_TOKEN_RE =
  /(\/\*[\s\S]*?\*\/|\/\/.*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\/(?![/*])(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\[\n])+\/[gimsuy]*)|(@[A-Za-z_]\w*)|(\b(?:0x[\da-fA-F_]+|\d[\d_]*(?:\.[\d_]+)?)\b)|([A-Za-z_$][\w$]*)(?=\s*\()|([A-Za-z_$][\w$]*)|(=>|===|!==|<=|>=|&&|\|\||\?\?|\.\.\.|[{}()[\].,:;=?<>+\-*/|&!]+)/g;

const JSON_TOKEN_RE =
  /("(?:\\.|[^"\\])*")(\s*:)?|(\b(?:true|false|null)\b)|(-?\b\d+(?:\.\d+)?\b)|([{}[\],:])/g;

function tokenizeTs(line: string): readonly CodeToken[] {
  const out: CodeToken[] = [];
  let cursor = 0;

  for (const match of line.matchAll(TS_TOKEN_RE)) {
    const start = match.index ?? 0;
    if (start > cursor) out.push({ kind: 'plain', text: line.slice(cursor, start) });

    const [full, comment, str, regex, dec, num, fnCall, ident, op] = match;
    if (comment) out.push({ kind: 'comment', text: full });
    else if (str) out.push({ kind: 'str', text: full });
    else if (regex) out.push({ kind: 'str', text: full });
    else if (dec) out.push({ kind: 'dec', text: full });
    else if (num) out.push({ kind: 'num', text: full });
    else if (fnCall) {
      if (KEYWORDS.has(fnCall)) out.push({ kind: 'kw', text: full });
      else if (BUILTIN_TYPES.has(fnCall)) out.push({ kind: 'type', text: full });
      else out.push({ kind: 'fn', text: full });
    } else if (ident) {
      const rest = line.slice(start + full.length);
      const before = line.slice(0, start);
      const isObjKey =
        /^\s*:(?!:)/.test(rest) &&
        !/\?\s*$/.test(before) &&
        !/\(\s*$/.test(before.trimEnd()) &&
        /(?:^|[{,]\s*)$/.test(before);
      if (KEYWORDS.has(ident)) out.push({ kind: 'kw', text: full });
      else if (BUILTIN_TYPES.has(ident) || /^[A-Z][A-Za-z0-9]*$/.test(ident)) {
        out.push({ kind: 'type', text: full });
      } else if (isObjKey) {
        out.push({ kind: 'prop', text: full });
      } else {
        out.push({ kind: 'plain', text: full });
      }
    } else if (op) {
      out.push({ kind: 'op', text: full });
    } else {
      out.push({ kind: 'plain', text: full });
    }
    cursor = start + full.length;
  }

  if (cursor < line.length) out.push({ kind: 'plain', text: line.slice(cursor) });
  return out;
}

function tokenizeJson(line: string): readonly CodeToken[] {
  const out: CodeToken[] = [];
  let cursor = 0;

  for (const match of line.matchAll(JSON_TOKEN_RE)) {
    const start = match.index ?? 0;
    if (start > cursor) out.push({ kind: 'plain', text: line.slice(cursor, start) });

    const [full, str, colon, boolNull, num, punct] = match;
    if (str) {
      if (colon) {
        out.push({ kind: 'prop', text: str });
        out.push({ kind: 'op', text: colon });
      } else {
        out.push({ kind: 'str', text: str });
      }
    } else if (boolNull) {
      out.push({ kind: 'kw', text: full });
    } else if (num) {
      out.push({ kind: 'num', text: full });
    } else if (punct) {
      out.push({ kind: 'op', text: full });
    } else {
      out.push({ kind: 'plain', text: full });
    }
    cursor = start + full.length;
  }

  if (cursor < line.length) out.push({ kind: 'plain', text: line.slice(cursor) });
  return out;
}

export function HighlightedLine({
  text,
  mode = 'ts',
}: {
  readonly text: string;
  readonly mode?: 'ts' | 'json';
}): ReactNode {
  const tokens = mode === 'json' ? tokenizeJson(text) : tokenizeTs(text);
  return tokens.map((tok, i) => {
    const color = TOKEN_COLOR[tok.kind];
    if (!color) return <span key={`${i}-${tok.text}`}>{tok.text}</span>;
    return (
      <span
        key={`${i}-${tok.text}`}
        style={{
          color,
          fontStyle: tok.kind === 'comment' ? 'italic' : undefined,
        }}
      >
        {tok.text}
      </span>
    );
  });
}

export function HighlightedBlock({
  code,
  mode = 'ts',
}: {
  readonly code: string;
  readonly mode?: 'ts' | 'json';
}): ReactNode {
  const lines = code.split('\n');
  return lines.map((line, i) => (
    <span key={`${i}-${line}`} className="block">
      <HighlightedLine text={line || ' '} mode={mode} />
    </span>
  ));
}
