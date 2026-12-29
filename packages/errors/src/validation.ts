import { NextRushError } from './base';

export interface ValidationIssue {
  path: string;
  message: string;
  rule?: string;
  expected?: unknown;
  received?: unknown;
}

const MAX_MESSAGE_ISSUES = 5;
const MAX_MESSAGE_LENGTH = 512;

function stripControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    out += code <= 0x1f || code === 0x7f ? ' ' : input[i]!;
  }
  return out;
}

export function formatValidationIssues(issues: readonly ValidationIssue[]): string {
  if (issues.length === 0) return 'Validation failed';
  const parts: string[] = [];
  const limit = Math.min(issues.length, MAX_MESSAGE_ISSUES);
  for (let i = 0; i < limit; i++) {
    const issue = issues[i]!;
    const rawIssue = issue as { readonly message?: unknown; readonly path?: unknown };
    const rawMsg = typeof rawIssue.message === 'string' ? rawIssue.message : 'Invalid input';
    const rawPath = typeof rawIssue.path === 'string' ? rawIssue.path : '';
    const msg = stripControlChars(rawMsg);
    const path = stripControlChars(rawPath);
    parts.push(path.length > 0 ? `${path}: ${msg}` : msg);
  }
  const remaining = issues.length - limit;
  const suffix = remaining > 0 ? ` (+${String(remaining)} more)` : '';
  const body = parts.join('; ');
  if (body.length + suffix.length <= MAX_MESSAGE_LENGTH) {
    return `${body}${suffix}`;
  }
  const fallbackSuffix = remaining > 0 ? `... (+${String(remaining)} more)` : '...';
  const budget = Math.max(0, MAX_MESSAGE_LENGTH - fallbackSuffix.length);
  return `${body.slice(0, budget)}${fallbackSuffix}`;
}

export class ValidationError extends NextRushError {
  readonly issues: ValidationIssue[];

  constructor(issues: ValidationIssue[], message?: string, status = 400) {
    const resolvedMessage = message ?? formatValidationIssues(issues);
    super(resolvedMessage, {
      status,
      code: 'VALIDATION_ERROR',
      expose: true,
    });
    this.issues = Object.freeze([...issues]) as ValidationIssue[];
  }

  static fromField(path: string, message: string, rule?: string, status = 400): ValidationError {
    return new ValidationError([{ path, message, rule }], undefined, status);
  }

  static fromFields(errors: Record<string, string>, status = 400): ValidationError {
    const issues = Object.entries(errors).map(([path, message]) => ({
      path,
      message,
    }));
    return new ValidationError(issues, undefined, status);
  }

  formatIssues(): string {
    return formatValidationIssues(this.issues);
  }

  hasErrorFor(path: string): boolean {
    return this.issues.some((issue) => issue.path === path);
  }

  getErrorsFor(path: string): ValidationIssue[] {
    return this.issues.filter((issue) => issue.path === path);
  }

  getFirstError(path: string): string | undefined {
    return this.issues.find((issue) => issue.path === path)?.message;
  }

  toFlatObject(): Record<string, string> {
    const result: Record<string, string> = {};
    for (const issue of this.issues) {
      result[issue.path] ??= issue.message;
    }
    return result;
  }

  override toJSON(): Record<string, unknown> {
    const issues = this.issues;
    const mapped = new Array<Record<string, unknown>>(issues.length);
    for (let i = 0; i < issues.length; i++) {
      const issue = issues[i]!;
      const out: Record<string, unknown> = { path: issue.path, message: issue.message };
      if (issue.rule !== undefined) out.rule = issue.rule;
      if (issue.expected !== undefined) out.expected = issue.expected;
      mapped[i] = out;
    }
    return {
      ...super.toJSON(),
      issues: mapped,
    };
  }
}

export class RequiredFieldError extends ValidationError {
  constructor(field: string, status = 400) {
    super(
      [{ path: field, message: `${field} is required`, rule: 'required' }],
      `${field} is required`,
      status
    );
  }
}

export class TypeMismatchError extends ValidationError {
  constructor(field: string, expected: string, received: string, status = 400) {
    super(
      [
        {
          path: field,
          message: `Expected ${expected}, received ${received}`,
          rule: 'type',
          expected,
          received,
        },
      ],
      `${field} must be of type ${expected}`,
      status
    );
  }
}

export class RangeValidationError extends ValidationError {
  constructor(field: string, min?: number, max?: number, status = 400) {
    const parts: string[] = [];
    if (min !== undefined) parts.push(`at least ${String(min)}`);
    if (max !== undefined) parts.push(`at most ${String(max)}`);
    const message = `${field} must be ${parts.join(' and ')}`;

    super([{ path: field, message, rule: 'range', expected: { min, max } }], message, status);
  }
}

export class LengthError extends ValidationError {
  constructor(field: string, min?: number, max?: number, status = 400) {
    const parts: string[] = [];
    if (min !== undefined) parts.push(`at least ${String(min)} characters`);
    if (max !== undefined) parts.push(`at most ${String(max)} characters`);
    const message = `${field} must be ${parts.join(' and ')}`;

    super([{ path: field, message, rule: 'length', expected: { min, max } }], message, status);
  }
}

export class PatternError extends ValidationError {
  constructor(field: string, pattern: string, message?: string, status = 400) {
    super(
      [
        {
          path: field,
          message: message ?? `${field} does not match required pattern`,
          rule: 'pattern',
          expected: pattern,
        },
      ],
      message ?? `${field} does not match required pattern`,
      status
    );
  }
}

export class InvalidEmailError extends ValidationError {
  constructor(field = 'email', status = 400) {
    super(
      [{ path: field, message: 'Invalid email address', rule: 'email' }],
      'Invalid email address',
      status
    );
  }
}

export class InvalidUrlError extends ValidationError {
  constructor(field = 'url', status = 400) {
    super([{ path: field, message: 'Invalid URL', rule: 'url' }], 'Invalid URL', status);
  }
}
