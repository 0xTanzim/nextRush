import { EXIT } from './exit-codes.js';
import { logError } from './logging.js';

export class CliError extends Error {
  constructor({ code = 'E_ERROR', message, fix = null, docs = null, exitCode = EXIT.FAILURE, details = null }) {
    super(message);
    this.name = 'CliError';
    this.code = code;
    this.fix = fix;
    this.docs = docs;
    this.exitCode = exitCode;
    this.details = details;
  }
}

export class UsageError extends CliError {
  constructor(message, { code = 'E_USAGE', fix = null, docs = null } = {}) {
    super({ code, message, fix, docs, exitCode: EXIT.USAGE });
    this.name = 'UsageError';
  }
}

export function toErrorReport(error) {
  const known = error instanceof CliError;
  return {
    code: known ? error.code : 'E_INTERNAL',
    message: error instanceof Error ? error.message : String(error),
    fix: known ? error.fix : null,
    docs: known ? error.docs : null,
  };
}

export function exitWithError(error, { json = false } = {}) {
  const report = toErrorReport(error);
  logError(report.message);
  if (report.fix) process.stderr.write(`  fix: ${report.fix}\n`);
  if (json) process.stdout.write(`${JSON.stringify({ ok: false, error: report, details: error?.details ?? null })}\n`);
  process.exit(error instanceof CliError ? error.exitCode : EXIT.FAILURE);
}
