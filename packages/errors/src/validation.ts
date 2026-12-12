import { NextRushError } from './base';

export interface ValidationIssue {
  path: string;
  message: string;
  rule?: string;
  expected?: unknown;
  received?: unknown;
}

export class ValidationError extends NextRushError {
  readonly issues: ValidationIssue[];

  constructor(issues: ValidationIssue[], message = 'Validation failed', status = 400) {
    super(message, {
      status,
      code: 'VALIDATION_ERROR',
      expose: true,
    });
    this.issues = Object.freeze([...issues]) as ValidationIssue[];
  }

  static fromField(path: string, message: string, rule?: string, status = 400): ValidationError {
    return new ValidationError([{ path, message, rule }], 'Validation failed', status);
  }

  static fromFields(errors: Record<string, string>, status = 400): ValidationError {
    const issues = Object.entries(errors).map(([path, message]) => ({
      path,
      message,
    }));
    return new ValidationError(issues, 'Validation failed', status);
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
      if (!result[issue.path]) {
        result[issue.path] = issue.message;
      }
    }
    return result;
  }

  override toJSON(): Record<string, unknown> {
    const issues = this.issues;
    const mapped = new Array<Record<string, unknown>>(issues.length);
    for (let i = 0; i < issues.length; i++) {
      const issue = issues[i] as ValidationIssue;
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
    if (min !== undefined) parts.push(`at least ${min}`);
    if (max !== undefined) parts.push(`at most ${max}`);
    const message = `${field} must be ${parts.join(' and ')}`;

    super([{ path: field, message, rule: 'range', expected: { min, max } }], message, status);
  }
}

export class LengthError extends ValidationError {
  constructor(field: string, min?: number, max?: number, status = 400) {
    const parts: string[] = [];
    if (min !== undefined) parts.push(`at least ${min} characters`);
    if (max !== undefined) parts.push(`at most ${max} characters`);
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
