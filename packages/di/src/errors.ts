import {
  NEXTRUSH_ERROR_BRAND,
  type ErrorSeverity,
  type NextRushDiagnosticError,
  type NextRushErrorEnvelope,
} from '@nextrush/types';
import type { Token } from './types.js';

export function describeThrown(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'symbol') return value.toString();
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'object') {
    if (value instanceof Error) return value.message;
    try {
      return Object.prototype.toString.call(value);
    } catch {
      return '[UnprintableObject]';
    }
  }
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return '[Unknown]';
}

export function formatToken(token: unknown): string {
  if (typeof token === 'string') return JSON.stringify(token);
  if (typeof token === 'symbol') return token.toString();
  if (typeof token === 'function') return token.name || '<AnonymousClass>';
  if (
    token &&
    typeof token === 'object' &&
    '__nextrushDelay' in token &&
    'forwardRef' in token &&
    typeof token.forwardRef === 'function'
  ) {
    try {
      const ref = token.forwardRef as () => unknown;
      const target = ref() as { name?: string } | undefined;
      return target?.name ? `delay(${target.name})` : 'delay(<AnonymousClass>)';
    } catch {
      return 'delay(<Unresolved>)';
    }
  }
  return describeThrown(token);
}

export interface DIErrorOptions {
  readonly fix?: string;
  readonly hint?: string;
  readonly docs?: string;
  readonly severity?: ErrorSeverity;
  readonly retryable?: boolean;
  readonly details?: Record<string, unknown>;
}

export class DIError extends Error implements NextRushDiagnosticError {
  readonly [NEXTRUSH_ERROR_BRAND] = true as const;
  readonly code: string;
  readonly status = 500;
  readonly expose = false;
  readonly fix?: string;
  readonly hint?: string;
  readonly docs?: string;
  readonly severity: ErrorSeverity;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(message: string, code = 'DI_ERROR', options?: DIErrorOptions) {
    super(message);
    this.name = 'DIError';
    this.code = code;
    this.fix = options?.fix ?? 'Inspect container registrations with inspectContainer(container) or doctorContainer(container).';
    this.hint = options?.hint;
    this.docs = options?.docs;
    this.severity = options?.severity ?? 'error';
    this.retryable = options?.retryable ?? false;
    this.details = options?.details;
    Object.setPrototypeOf(this, new.target.prototype);
  }

  toJSON(): NextRushErrorEnvelope {
    return {
      schema: 'nextrush.error.v1',
      error: this.name,
      code: this.code,
      message: this.message,
      status: this.status,
      ...(this.fix !== undefined ? { fix: this.fix } : {}),
      ...(this.hint !== undefined ? { hint: this.hint } : {}),
      ...(this.docs !== undefined ? { docs: this.docs } : {}),
      severity: this.severity,
      retryable: this.retryable,
      ...(this.details !== undefined ? { details: this.details } : {}),
    };
  }
}

export class DependencyResolutionError extends DIError {
  readonly missingDependency: string;
  readonly chain: readonly string[];

  constructor(missingToken: Token, chain: readonly string[] = []) {
    const missingDependency = formatToken(missingToken);
    const fullChainArray = [...chain, missingDependency];
    const fullChain = fullChainArray.join(' -> ');
    const fix = `Register ${missingDependency} in your @Module({ providers: [...] }), registerControllers(app, [...], { providers: [${missingDependency}] }), or container.register(...), or mark it @Optional().`;
    const message = [
      `Cannot resolve dependency ${missingDependency}.`,
      `Resolution chain: ${fullChain}`,
      'How to fix:',
      `  1. Register ${missingDependency} in your @Module({ providers: [...] }), registerControllers(app, [...], { providers: [${missingDependency}] }), or container.register(...).`,
      '  2. If the dependency is optional, mark it with @Optional() or { token, optional: true } in static inject.',
      '  3. Check for mismatched string/symbol token identities across modules.',
    ].join('\n');

    super(message, 'DI_MISSING_DEPENDENCY', {
      fix,
      details: { missingDependency, chain: fullChainArray },
    });
    this.name = 'DependencyResolutionError';
    this.missingDependency = missingDependency;
    this.chain = Object.freeze(fullChainArray);
  }
}

export class CircularDependencyError extends DIError {
  readonly cycle: readonly string[];

  constructor(cycle: readonly string[]) {
    const rendered = cycle.join(' -> ');
    const fix = 'Extract shared logic into a third service or wrap one constructor edge with delay(() => TargetService).';
    const message = [
      `Circular dependency detected: ${rendered}`,
      'How to fix:',
      '  1. Extract shared logic into a third service to break the cycle (recommended).',
      '  2. Or wrap one constructor edge with delay(() => TargetService) via @inject(delay(() => TargetService)) or static inject.',
    ].join('\n');

    super(message, 'DI_CIRCULAR_DEPENDENCY', {
      fix,
      details: { cycle },
    });
    this.name = 'CircularDependencyError';
    this.cycle = Object.freeze([...cycle]);
  }
}

export class InvalidProviderError extends DIError {
  readonly token: string;

  constructor(token: unknown, reason: string) {
    const label = formatToken(token);
    const fix = `Provide exactly one valid { useClass }, { useValue }, or { useFactory } for ${label}.`;
    const message = [
      `Invalid provider for token ${label}: ${reason}`,
      'How to fix:',
      '  1. Provide exactly one of { useClass }, { useValue }, or { useFactory }.',
      '  2. Ensure useClass is a constructable class and useFactory is a function.',
    ].join('\n');

    super(message, 'DI_INVALID_PROVIDER', {
      fix,
      details: { token: label, reason },
    });
    this.name = 'InvalidProviderError';
    this.token = label;
  }
}

export class ModuleVisibilityError extends DIError {
  readonly consumerModule: string;
  readonly providerModule: string;
  readonly consumerToken: string;
  readonly token: string;

  constructor(
    consumerModule: string,
    consumerToken: Token,
    providerModule: string,
    token: Token,
    reason: 'not-exported' | 'not-imported',
  ) {
    const consumerLabel = formatToken(consumerToken);
    const tokenLabel = formatToken(token);
    const detail =
      reason === 'not-exported'
        ? `Module "${providerModule}" owns ${tokenLabel} but does not list it in exports.`
        : `Module "${consumerModule}" does not import module "${providerModule}" which exports ${tokenLabel}.`;

    const fixLine =
      reason === 'not-exported'
        ? `  1. Add ${tokenLabel} to @Module({ exports: [${tokenLabel}] }) in "${providerModule}".`
        : `  1. Add ${providerModule} to @Module({ imports: [${providerModule}] }) in "${consumerModule}".`;

    const message = [
      `Module encapsulation violation: ${consumerLabel} (in module "${consumerModule}") cannot inject ${tokenLabel}.`,
      detail,
      'How to fix:',
      fixLine,
      '  2. Or move shared providers into a common exported module.',
    ].join('\n');

    super(message, 'DI_MODULE_VISIBILITY', {
      fix: fixLine.trim(),
      details: {
        consumerModule,
        consumerToken: consumerLabel,
        providerModule,
        token: tokenLabel,
        reason,
      },
    });
    this.name = 'ModuleVisibilityError';
    this.consumerModule = consumerModule;
    this.providerModule = providerModule;
    this.consumerToken = consumerLabel;
    this.token = tokenLabel;
  }
}

export class MissingDependencyMetadataError extends DIError {
  readonly targetName: string;
  readonly expectedParamCount: number;

  constructor(targetName: string, expectedParamCount: number) {
    const message = [
      `Cannot infer constructor dependencies for ${targetName} (constructor expects ${String(expectedParamCount)} parameter(s), but 0 metadata entries were found).`,
      'Why this happened:',
      '  TypeScript erases constructor parameter types at runtime unless explicit metadata or emitDecoratorMetadata + reflect-metadata is present.',
      'How to fix (pick any one):',
      `  1. Add \`static readonly inject = [YourService] as const;\` on ${targetName} (recommended — works everywhere without reflect-metadata).`,
      '  2. Add `@inject(YourService)` on each constructor parameter (works with `@` decorators without reflect-metadata).',
      '  3. Enable `"emitDecoratorMetadata": true` in tsconfig.json and `import "reflect-metadata"` once at your app entry point.',
    ].join('\n');

    super(message, 'DI_MISSING_METADATA', {
      fix: `Add static readonly inject = [...] as const or @inject(...) parameters on ${targetName}.`,
      details: { targetName, expectedParamCount },
    });
    this.name = 'MissingDependencyMetadataError';
    this.targetName = targetName;
    this.expectedParamCount = expectedParamCount;
  }
}
