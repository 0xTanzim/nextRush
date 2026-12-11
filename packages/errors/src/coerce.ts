export interface ErrorChainEntry {
  readonly name?: string;
  readonly message: string;
  readonly code?: string;
  readonly relation: 'root' | 'cause' | 'suppressed' | 'aggregate';
}

const UNCONVERTIBLE_THROWN = 'Non-Error value thrown (not convertible to string)';
const MAX_CHAIN_DEPTH = 5;

export function describeThrown(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    return String(value);
  } catch {
    return UNCONVERTIBLE_THROWN;
  }
}

function safeReadString(record: Record<string, unknown>, key: string): string | undefined {
  try {
    const v = record[key];
    return typeof v === 'string' ? v : undefined;
  } catch {
    return undefined;
  }
}

function safeReadNumber(record: Record<string, unknown>, key: string): number | undefined {
  try {
    const v = record[key];
    return typeof v === 'number' ? v : undefined;
  } catch {
    return undefined;
  }
}

export function getErrorStatus(error: unknown): number {
  if (error !== null && typeof error === 'object') {
    const status = safeReadNumber(error as Record<string, unknown>, 'status');
    if (status !== undefined && Number.isInteger(status) && status >= 400 && status < 600) {
      return status;
    }
  }
  return 500;
}

export function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  if (typeof value !== 'object' || value === null) {
    return new Error(describeThrown(value), { cause: value });
  }
  const record = value as Record<string, unknown>;
  const message = safeReadString(record, 'message') ?? describeThrown(value);
  const error = new Error(message, { cause: value }) as Error & { status?: number; code?: string };
  const status = safeReadNumber(record, 'status');
  if (status !== undefined) error.status = status;
  const code = safeReadString(record, 'code');
  if (code !== undefined) error.code = code;
  return error;
}

function pushChainNode(
  node: unknown,
  relation: ErrorChainEntry['relation'],
  depth: number,
  maxDepth: number,
  seen: Set<unknown>,
  out: ErrorChainEntry[]
): void {
  if (node === undefined || node === null || depth > maxDepth) return;
  if (typeof node !== 'object') {
    out.push({ message: describeThrown(node), relation });
    return;
  }
  if (seen.has(node)) return;
  seen.add(node);

  const rec = node as Record<string, unknown>;
  const name = safeReadString(rec, 'name');
  const message = safeReadString(rec, 'message') ?? describeThrown(node);
  const code = safeReadString(rec, 'code');
  const entry: {
    name?: string;
    message: string;
    code?: string;
    relation: ErrorChainEntry['relation'];
  } = { message, relation };
  if (name !== undefined) entry.name = name;
  if (code !== undefined) entry.code = code;
  out.push(entry);

  if (depth === maxDepth) return;

  try {
    if ('suppressed' in rec && rec.suppressed !== undefined) {
      pushChainNode(rec.suppressed, 'suppressed', depth + 1, maxDepth, seen, out);
    }
  } catch {
    return;
  }

  try {
    if ('errors' in rec && Array.isArray(rec.errors)) {
      const list = rec.errors as unknown[];
      for (let i = 0; i < list.length; i++) {
        pushChainNode(list[i], 'aggregate', depth + 1, maxDepth, seen, out);
      }
    }
  } catch {
    return;
  }

  try {
    if ('cause' in rec && rec.cause !== undefined) {
      pushChainNode(rec.cause, 'cause', depth + 1, maxDepth, seen, out);
    }
  } catch {
    return;
  }
}

export function unwrapErrorChain(error: unknown, maxDepth = MAX_CHAIN_DEPTH): ErrorChainEntry[] {
  const limit = maxDepth > MAX_CHAIN_DEPTH ? MAX_CHAIN_DEPTH : maxDepth < 0 ? 0 : maxDepth;
  if (error !== null && typeof error === 'object') {
    const rec = error as Record<string, unknown>;
    let cause: unknown;
    let suppressed: unknown;
    let errors: unknown;
    try {
      cause = rec.cause;
      suppressed = rec.suppressed;
      errors = rec.errors;
    } catch {
      cause = null;
    }
    if (cause === undefined && suppressed === undefined && !Array.isArray(errors)) {
      const name = safeReadString(rec, 'name');
      const message = safeReadString(rec, 'message') ?? describeThrown(error);
      const code = safeReadString(rec, 'code');
      const entry: { message: string; relation: 'root'; name?: string; code?: string } = {
        message,
        relation: 'root',
      };
      if (name !== undefined) entry.name = name;
      if (code !== undefined) entry.code = code;
      return [entry];
    }
  }
  const out: ErrorChainEntry[] = [];
  pushChainNode(error, 'root', 0, limit, new Set<unknown>(), out);
  return out;
}
