import { NextRushError, type ErrorSeverity } from '@nextrush/errors';

export interface ClassErrorOptions {
  readonly status?: number;
  readonly fix?: string;
  readonly hint?: string;
  readonly docs?: string;
  readonly severity?: ErrorSeverity;
  readonly retryable?: boolean;
  readonly cause?: unknown;
  readonly details?: Record<string, unknown>;
}

export class ClassError extends NextRushError {
  constructor(message: string, code = 'CLASS_ERROR', options: ClassErrorOptions = {}) {
    super(message, {
      status: options.status ?? 500,
      code,
      expose: false,
      fix: options.fix,
      hint: options.hint,
      docs: options.docs,
      severity: options.severity ?? 'error',
      retryable: options.retryable ?? false,
      cause: options.cause,
      details: options.details,
    });
    this.name = 'ClassError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class ModuleCollisionError extends ClassError {
  readonly moduleName: string;

  constructor(moduleName: string) {
    super(
      `Duplicate @Module class name "${moduleName}" detected in module graph. Each @Module class must have a unique class name.`,
      'CLASS_MODULE_COLLISION',
      {
        fix: `Rename one of the duplicate "${moduleName}" @Module classes so every module in the graph has a unique class name.`,
      },
    );
    this.name = 'ModuleCollisionError';
    this.moduleName = moduleName;
  }
}
