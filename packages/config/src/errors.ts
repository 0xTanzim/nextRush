import { NextRushError } from '@nextrush/errors';
import { scrubSecretsInText, scrubUrlCredentials } from './redaction';
import type { ConfigValidationIssue } from './types';

export class ConfigError extends NextRushError {
  constructor(
    message: string,
    code: string,
    options: {
      readonly fix?: string;
      readonly hint?: string;
      readonly cause?: unknown;
      readonly details?: Record<string, unknown>;
    } = {}
  ) {
    super(message, {
      status: 500,
      code,
      expose: false,
      severity: 'fatal',
      fix: options.fix,
      hint: options.hint,
      cause: options.cause,
      details: options.details,
    });
    this.name = 'ConfigError';
  }
}

function buildValidationFix(issues: readonly ConfigValidationIssue[]): string {
  const lines = issues.map((issue) => `${issue.envVar}=<${issue.message}>`);
  return `Set the missing or invalid configuration values in your environment or .env file:\n${lines.join('\n')}`;
}

export class ConfigValidationError extends ConfigError {
  readonly issues: readonly ConfigValidationIssue[];

  constructor(
    issues: readonly ConfigValidationIssue[],
    options?: { readonly prefix?: string; readonly secretValues?: ReadonlySet<string> }
  ) {
    const secretValues = options?.secretValues;
    const frozenIssues = Object.freeze(
      issues.map((item) =>
        Object.freeze({
          ...item,
          message: scrubSecretsInText(item.message, secretValues),
        })
      )
    );
    const summary = frozenIssues
      .map((issue) => `  - ${issue.envVar} (${issue.key}): ${issue.message}`)
      .join('\n');
    const scope = options?.prefix ? ` (prefix "${options.prefix}")` : '';
    super(
      `[@nextrush/config] Configuration validation failed${scope} with ${String(frozenIssues.length)} issue(s):\n${summary}`,
      'CONFIG_VALIDATION_FAILED',
      {
        fix: buildValidationFix(frozenIssues),
        details: {
          issueCount: frozenIssues.length,
          keys: frozenIssues.map((i) => i.envVar),
        },
      }
    );
    this.name = 'ConfigValidationError';
    this.issues = frozenIssues;
  }
}

export class ConfigSourceError extends ConfigError {
  readonly sourceName: string;

  constructor(
    sourceName: string,
    message: string,
    code:
      | 'CONFIG_SOURCE_FAILED'
      | 'CONFIG_SOURCE_TIMEOUT'
      | 'CONFIG_FILE_PARSE_FAILED'
      | 'CONFIG_FILE_NOT_FOUND' = 'CONFIG_SOURCE_FAILED',
    options: {
      readonly fix?: string;
      readonly cause?: unknown;
      readonly secretValues?: ReadonlySet<string>;
    } = {}
  ) {
    const safeMsg =
      options.secretValues !== undefined
        ? scrubSecretsInText(message, options.secretValues)
        : scrubUrlCredentials(message);
    super(`[@nextrush/config] Source "${sourceName}": ${safeMsg}`, code, {
      fix: options.fix,
      cause: options.cause,
      details: { sourceName },
    });
    this.name = 'ConfigSourceError';
    this.sourceName = sourceName;
  }
}
