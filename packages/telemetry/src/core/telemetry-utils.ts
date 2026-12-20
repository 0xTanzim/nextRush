import type { Context } from '@nextrush/types';
import { describeThrownRecord, unwrapErrorChain } from './span-record';
import type { IgnoreRule, SpanEventRecord } from './types';

export function computeErrorFingerprint(error: unknown, routePattern = ''): string {
  const described = describeThrownRecord(error);
  const firstFrame =
    typeof described.stack === 'string'
      ? (described.stack.split('\n')[1]?.trim() ?? '')
      : '';
  const input = `${described.name}|${routePattern}|${described.message.slice(0, 120)}|${firstFrame.slice(0, 120)}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `err_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function hashUserIdSync(userId: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < userId.length; i++) {
    const ch = userId.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ ch, 0x85ebca6b);
  }
  return `usr_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function compileIgnoreMatcher(
  rules: readonly IgnoreRule[] | undefined,
  onPredicateError?: (err: unknown) => void,
): ((ctx: Context) => boolean) | undefined {
  if (!rules || rules.length === 0) return undefined;
  const exactPaths = new Set<string>();
  const prefixes: string[] = [];
  const regexes: RegExp[] = [];
  const predicates: ((ctx: Context) => boolean)[] = [];

  for (const rule of rules) {
    if (typeof rule === 'string') {
      if (rule.endsWith('*')) {
        prefixes.push(rule.slice(0, -1));
      } else {
        exactPaths.add(rule);
      }
    } else if (rule instanceof RegExp) {
      regexes.push(rule);
    } else if (typeof rule === 'function') {
      predicates.push(rule);
    }
  }

  return (ctx: Context): boolean => {
    const p = ctx.path;
    if (exactPaths.has(p)) return true;
    for (const prefix of prefixes) {
      if (p.startsWith(prefix)) return true;
    }
    for (const re of regexes) {
      if (re.test(p)) return true;
    }
    for (const pred of predicates) {
      try {
        if (pred(ctx)) return true;
      } catch (err: unknown) {
        onPredicateError?.(err);
        continue;
      }
    }
    return false;
  };
}

export function detectClockClamped(): boolean {
  if (typeof globalThis.performance === 'undefined' || typeof globalThis.performance.now !== 'function') {
    return false;
  }
  const t0 = globalThis.performance.now();
  const t1 = globalThis.performance.now();
  return t0 === t1 && t0 === 0;
}

export function statusClassIndex(statusCode: number, aborted: boolean): number {
  if (aborted) return 4;
  if (statusCode >= 500) return 3;
  if (statusCode >= 400) return 2;
  if (statusCode >= 300) return 1;
  return 0;
}

export function buildExceptionEvents(error: unknown, timeMs: number): SpanEventRecord[] {
  const chain = unwrapErrorChain(error, 5);
  const events: SpanEventRecord[] = [];
  for (const node of chain) {
    const described = describeThrownRecord(node);
    events.push({
      name: 'exception',
      timeMs,
      attributes: {
        'exception.type': described.name,
        'exception.message': described.message,
        ...(described.stack ? { 'exception.stacktrace': described.stack } : {}),
      },
    });
  }
  return events;
}
