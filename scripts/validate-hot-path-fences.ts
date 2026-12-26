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
  const templateBraceDepths: number[] = [];
  let i = 0;
  const len = source.length;

  const skipTemplateSegment = (): void => {
    out.push(' ');
    while (i < len) {
      const tc = source[i]!;
      if (tc === '\\') {
        i += 2;
        continue;
      }
      if (tc === '`') {
        i++;
        return;
      }
      if (tc === '$' && source[i + 1] === '{') {
        out.push('(');
        i += 2;
        templateBraceDepths.push(0);
        return;
      }
      i++;
    }
  };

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
    if (ch === "'" || ch === '"') {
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
    if (ch === '`') {
      i++;
      skipTemplateSegment();
      continue;
    }
    if (ch === '{') {
      if (templateBraceDepths.length > 0) {
        templateBraceDepths[templateBraceDepths.length - 1]!++;
      }
      out.push(ch);
      i++;
      continue;
    }
    if (ch === '}') {
      if (templateBraceDepths.length > 0) {
        const depth = templateBraceDepths[templateBraceDepths.length - 1]!;
        if (depth === 0) {
          templateBraceDepths.pop();
          out.push(')');
          i++;
          skipTemplateSegment();
          continue;
        }
        templateBraceDepths[templateBraceDepths.length - 1] = depth - 1;
      }
      out.push(ch);
      i++;
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join('');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sliceBalancedBraceSpan(code: string, openIdx: number): string | undefined {
  let depth = 0;
  for (let i = openIdx; i < code.length; i++) {
    const ch = code[i];
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      return code.slice(openIdx, i + 1);
    }
  }
  return undefined;
}

function skipWhitespace(code: string, start: number): number {
  let i = start;
  while (i < code.length) {
    const ch = code[i]!;
    if (ch !== ' ' && ch !== '\t' && ch !== '\n' && ch !== '\r') break;
    i++;
  }
  return i;
}

function skipBalancedGroup(code: string, openIdx: number, openCh: string, closeCh: string): number {
  let depth = 0;
  for (let i = openIdx; i < code.length; i++) {
    const ch = code[i]!;
    if (ch === openCh) depth++;
    else if (ch === closeCh && --depth === 0) return i + 1;
  }
  return -1;
}

function skipBalancedAngleGroup(code: string, openIdx: number): number {
  let depth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  for (let i = openIdx; i < code.length; i++) {
    const ch = code[i]!;
    if (ch === '=' && code[i + 1] === '>') {
      i++;
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    else if (ch === '[') bracketDepth++;
    else if (ch === ']' && bracketDepth > 0) bracketDepth--;
    else if (ch === '{') braceDepth++;
    else if (ch === '}' && braceDepth > 0) braceDepth--;
    else if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      if (ch === '<') depth++;
      else if (ch === '>' && --depth === 0) return i + 1;
    }
  }
  return -1;
}

function sliceArrowExpressionSpan(code: string, start: number): string {
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let angleDepth = 0;
  let i = start;
  while (i < code.length) {
    const ch = code[i]!;
    if (ch === '=' && code[i + 1] === '>') {
      i += 2;
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')') {
      if (parenDepth === 0) break;
      parenDepth--;
    } else if (ch === '[') bracketDepth++;
    else if (ch === ']') {
      if (bracketDepth === 0) break;
      bracketDepth--;
    } else if (ch === '{') braceDepth++;
    else if (ch === '}') {
      if (braceDepth === 0) break;
      braceDepth--;
    } else if (ch === '<') angleDepth++;
    else if (ch === '>' && angleDepth > 0) angleDepth--;
    else if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0 && angleDepth === 0) {
      if (ch === ';' || ch === ',') break;
      if (ch === '\n' || ch === '\r') {
        const nextIdx = skipWhitespace(code, i);
        const rest = code.slice(nextIdx);
        if (/^(?:export|const|let|var|function|class|interface|type)\b/.test(rest)) {
          break;
        }
      }
    }
    i++;
  }
  return code.slice(start, i);
}

function isInsideClassBody(code: string, index: number): boolean {
  let braceDepth = 0;
  for (let i = index - 1; i >= 0; i--) {
    const ch = code[i]!;
    if (ch === '}') {
      braceDepth++;
    } else if (ch === '{') {
      if (braceDepth > 0) {
        braceDepth--;
        continue;
      }
      let headerStart = i - 1;
      let headerDepth = 0;
      while (headerStart >= 0) {
        const hc = code[headerStart]!;
        if (hc === '}' || hc === ')' || hc === ']' || hc === '>') {
          headerDepth++;
        } else if (hc === '{' || hc === '(' || hc === '[' || hc === '<') {
          if (headerDepth > 0) headerDepth--;
          else break;
        } else if (hc === ';' && headerDepth === 0) {
          break;
        }
        headerStart--;
      }
      const header = code.slice(headerStart + 1, i);
      return /\bclass\b/.test(header);
    }
  }
  return false;
}

function findTypeAnnotationEnd(code: string, start: number, stopChar: '=' | '=>'): number {
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let angleDepth = 0;
  for (let i = start; i < code.length; i++) {
    const ch = code[i]!;
    const next = code[i + 1];
    if (ch === '=' && next === '>') {
      if (stopChar === '=>' && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0 && angleDepth === 0) {
        return i;
      }
      i++;
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    else if (ch === '[') bracketDepth++;
    else if (ch === ']' && bracketDepth > 0) bracketDepth--;
    else if (ch === '{') braceDepth++;
    else if (ch === '}' && braceDepth > 0) braceDepth--;
    else if (ch === '<') angleDepth++;
    else if (ch === '>' && angleDepth > 0) angleDepth--;
    else if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0 && angleDepth === 0) {
      if (ch === ';') return -1;
      if (stopChar === '=' && ch === '=' && next !== '=') return i;
    }
  }
  return -1;
}

function findArrowBodySpans(code: string, escaped: string): string[] {
  const spans: string[] = [];
  const headerRe = new RegExp(
    `(?:^|[;{}\n])[ \\t\\r]*(?:((?:export\\s+)?(?:const|let|var)\\s+)|(?:(?:public|private|protected|static|readonly|override|declare|accessor)\\s+)*)${escaped}(?![A-Za-z0-9_$])`,
    'g',
  );
  for (const match of code.matchAll(headerRe)) {
    const isVarDecl = match[1] !== undefined;
    if (!isVarDecl && !isInsideClassBody(code, match.index + match[0].length - 1)) {
      continue;
    }
    let i = skipWhitespace(code, match.index + match[0].length);
    if (code[i] === ':') {
      i = findTypeAnnotationEnd(code, i + 1, '=');
      if (i === -1) continue;
    }
    if (code[i] !== '=' || code[i + 1] === '=' || code[i + 1] === '>') continue;
    i = skipWhitespace(code, i + 1);
    const afterAsync = code[i + 5];
    if (
      code.startsWith('async', i) &&
      (afterAsync === ' ' ||
        afterAsync === '\t' ||
        afterAsync === '\n' ||
        afterAsync === '\r' ||
        afterAsync === '(' ||
        afterAsync === '<')
    ) {
      i = skipWhitespace(code, i + 5);
    }
    if (code[i] === '<') {
      i = skipBalancedAngleGroup(code, i);
      if (i === -1) continue;
      i = skipWhitespace(code, i);
    }
    if (code[i] === '(') {
      i = skipBalancedGroup(code, i, '(', ')');
      if (i === -1) continue;
    } else if (/[A-Za-z_$]/.test(code[i] ?? '')) {
      i++;
      while (i < code.length && /[A-Za-z0-9_$]/.test(code[i]!)) i++;
    } else {
      continue;
    }
    i = skipWhitespace(code, i);
    if (code[i] === ':') {
      i = findTypeAnnotationEnd(code, i + 1, '=>');
      if (i === -1) continue;
    }
    if (code[i] !== '=' || code[i + 1] !== '>') continue;
    i = skipWhitespace(code, i + 2);
    if (code[i] === '{') {
      const span = sliceBalancedBraceSpan(code, i);
      if (span !== undefined) spans.push(span);
    } else if (i < code.length) {
      spans.push(sliceArrowExpressionSpan(code, i));
    }
  }
  return spans;
}

function prevTokenAllowsTypeLiteral(code: string, braceIdx: number): boolean {
  let j = braceIdx - 1;
  while (j >= 0 && (code[j] === ' ' || code[j] === '\t' || code[j] === '\n' || code[j] === '\r')) j--;
  if (j < 0) return false;
  const ch = code[j]!;
  if (':|&?([<,'.includes(ch)) return true;
  if (ch === '>' && code[j - 1] === '=') return true;
  if (/[A-Za-z0-9_$]/.test(ch)) {
    const end = j + 1;
    while (j >= 0 && /[A-Za-z0-9_$]/.test(code[j]!)) j--;
    const word = code.slice(j + 1, end);
    return (
      word === 'is' ||
      word === 'extends' ||
      word === 'infer' ||
      word === 'keyof' ||
      word === 'readonly' ||
      word === 'asserts'
    );
  }
  return false;
}

function skipReturnTypeToBodyBrace(code: string, start: number): number {
  let parenDepth = 0;
  let bracketDepth = 0;
  let angleDepth = 0;
  for (let i = start; i < code.length; i++) {
    const ch = code[i]!;
    const next = code[i + 1];
    if (ch === '=' && next === '>') {
      i++;
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    else if (ch === '[') bracketDepth++;
    else if (ch === ']' && bracketDepth > 0) bracketDepth--;
    else if (ch === '<') angleDepth++;
    else if (ch === '>' && angleDepth > 0) angleDepth--;
    else if (ch === '{') {
      if (parenDepth > 0 || bracketDepth > 0 || angleDepth > 0 || prevTokenAllowsTypeLiteral(code, i)) {
        const end = skipBalancedGroup(code, i, '{', '}');
        if (end === -1) return -1;
        i = end - 1;
        continue;
      }
      return i;
    } else if (parenDepth === 0 && bracketDepth === 0 && angleDepth === 0) {
      if (ch === ';' || (ch === '=' && next !== '=')) return -1;
    }
  }
  return -1;
}

function skipFunctionSignatureToBody(code: string, start: number): number {
  let i = skipWhitespace(code, start);
  if (code[i] === '<') {
    i = skipBalancedAngleGroup(code, i);
    if (i === -1) return -1;
    i = skipWhitespace(code, i);
  }
  if (code[i] !== '(') return -1;
  i = skipBalancedGroup(code, i, '(', ')');
  if (i === -1) return -1;
  i = skipWhitespace(code, i);
  if (code[i] === ':') {
    return skipReturnTypeToBodyBrace(code, i + 1);
  }
  return code[i] === '{' ? i : -1;
}

function findSymbolDeclarations(code: string, symbol: string): { found: boolean; spans: string[] } {
  const escaped = escapeRegExp(symbol);
  const fnHeaderRe = new RegExp(
    `(?:export\\s+(?:default\\s+)?)?(?:async\\s+)?function\\s+${escaped}(?![A-Za-z0-9_$])`,
    'g',
  );
  const methodHeaderRe = new RegExp(
    `(?:^|[;{}\\n])[ \\t\\r]*(?:(?:public|private|protected|static|async|override|get|set)\\s+)*${escaped}(?![A-Za-z0-9_$])`,
    'g',
  );
  const spans: string[] = [];
  const seenBodyStarts = new Set<number>();
  let found = false;
  for (const headerRe of [fnHeaderRe, methodHeaderRe]) {
    for (const match of code.matchAll(headerRe)) {
      const bodyStart = skipFunctionSignatureToBody(code, match.index + match[0].length);
      if (bodyStart === -1) continue;
      found = true;
      if (seenBodyStarts.has(bodyStart)) continue;
      seenBodyStarts.add(bodyStart);
      const span = sliceBalancedBraceSpan(code, bodyStart);
      if (span !== undefined) spans.push(span);
    }
  }
  for (const span of findArrowBodySpans(code, escaped)) {
    found = true;
    spans.push(span);
  }
  return { found, spans };
}

function buildAngleCloseMap(code: string): Map<number, number> {
  const closeByOpen = new Map<number, number>();
  const stack: number[] = [];
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (ch === '<') {
      stack.push(i);
    } else if (ch === '>') {
      if (code[i - 1] === '=') continue;
      const open = stack.pop();
      if (open !== undefined) {
        closeByOpen.set(open, i + 1);
      }
    }
  }
  return closeByOpen;
}

function bodyContainsForbiddenToken(body: string, token: string): boolean {
  if (body.includes(token)) return true;
  if (token.startsWith('new ') && token.endsWith('(')) {
    const ctor = token.slice(4, -1).trim();
    if (ctor.length > 0) {
      const re = new RegExp(`\\bnew\\s+${escapeRegExp(ctor)}\\s*(?=<|\\()`, 'g');
      let closeByOpen: Map<number, number> | undefined;
      for (const match of body.matchAll(re)) {
        let i = match.index + match[0].length;
        if (body[i] === '<') {
          closeByOpen ??= buildAngleCloseMap(body);
          const end = closeByOpen.get(i);
          if (end === undefined) continue;
          i = skipWhitespace(body, end);
        }
        if (body[i] === '(') return true;
      }
    }
  }
  return false;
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
      const { found, spans } = findSymbolDeclarations(code, symbol);
      if (!found) {
        violations.push(`${fence.id}: symbol "${symbol}" not found in ${fence.file}`);
        continue;
      }
      if (fence.forbidden !== undefined && fence.forbidden.length > 0) {
        for (const token of fence.forbidden) {
          if (spans.some((body) => bodyContainsForbiddenToken(body, token))) {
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
