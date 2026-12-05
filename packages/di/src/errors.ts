import type { Token } from './types.js';

/**
 * Formats a DI token into a concise human-readable label for diagnostics.
 */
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
  return String(token);
}

/**
 * Base error for all `@nextrush/di` failures.
 * Always carries a stable machine-readable `.code` and actionable remediation steps.
 */
export class DIError extends Error {
  readonly code: string;

  constructor(message: string, code = 'DI_ERROR') {
    super(message);
    this.name = 'DIError';
    this.code = code;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Thrown when a required dependency token is not registered in the container.
 */
export class DependencyResolutionError extends DIError {
  readonly missingDependency: string;
  readonly chain: readonly string[];

  constructor(missingToken: Token, chain: readonly string[] = []) {
    const missingDependency = formatToken(missingToken);
    const fullChain = chain.length > 0 ? [...chain, missingDependency].join(' -> ') : missingDependency;
    const message = [
      `Cannot resolve dependency ${missingDependency}.`,
      `Resolution chain: ${fullChain}`,
      'How to fix:',
      `  1. Register ${missingDependency} in your @Module({ providers: [...] }), registerControllers(app, [...], { providers: [${missingDependency}] }), or container.register(...).`,
      '  2. If the dependency is optional, mark it with @Optional() or { token, optional: true } in static inject.',
      '  3. Check for mismatched string/symbol token identities across modules.',
    ].join('\n');

    super(message, 'DI_MISSING_DEPENDENCY');
    this.name = 'DependencyResolutionError';
    this.missingDependency = missingDependency;
    this.chain = Object.freeze([...chain, missingDependency]);
  }
}

/**
 * Thrown when the dependency graph contains an unbroken cycle.
 */
export class CircularDependencyError extends DIError {
  readonly cycle: readonly string[];

  constructor(cycle: readonly string[]) {
    const rendered = cycle.join(' -> ');
    const message = [
      `Circular dependency detected: ${rendered}`,
      'How to fix:',
      '  1. Extract shared logic into a third service to break the cycle (recommended).',
      '  2. Or wrap one constructor edge with delay(() => TargetService) via @inject(delay(() => TargetService)) or static inject.',
    ].join('\n');

    super(message, 'DI_CIRCULAR_DEPENDENCY');
    this.name = 'CircularDependencyError';
    this.cycle = Object.freeze([...cycle]);
  }
}

/**
 * Thrown when a provider definition or scope configuration is invalid.
 */
export class InvalidProviderError extends DIError {
  readonly token: string;

  constructor(token: unknown, reason: string) {
    const label = formatToken(token);
    const message = [
      `Invalid provider for token ${label}: ${reason}`,
      'How to fix:',
      '  1. Provide exactly one of { useClass }, { useValue }, or { useFactory }.',
      '  2. Ensure useClass is a constructable class and useFactory is a function.',
    ].join('\n');

    super(message, 'DI_INVALID_PROVIDER');
    this.name = 'InvalidProviderError';
    this.token = label;
  }
}

/**
 * Thrown at boot time when a module attempts to inject a provider owned by
 * another module that was not exported or imported.
 */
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

    const fix =
      reason === 'not-exported'
        ? `  1. Add ${tokenLabel} to @Module({ exports: [${tokenLabel}] }) in "${providerModule}".`
        : `  1. Add ${providerModule} to @Module({ imports: [${providerModule}] }) in "${consumerModule}".`;

    const message = [
      `Module encapsulation violation: ${consumerLabel} (in module "${consumerModule}") cannot inject ${tokenLabel}.`,
      detail,
      'How to fix:',
      fix,
      '  2. Or move shared providers into a common exported module.',
    ].join('\n');

    super(message, 'DI_MODULE_VISIBILITY');
    this.name = 'ModuleVisibilityError';
    this.consumerModule = consumerModule;
    this.providerModule = providerModule;
    this.consumerToken = consumerLabel;
    this.token = tokenLabel;
  }
}

/**
 * Thrown at boot time when a class constructor expects required parameters
 * (`Ctor.length > 0`) but has no dependency metadata (`static inject`, `@inject`,
 * or `reflect-metadata` `design:paramtypes`). Prevents silent `undefined` injection!
 */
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

    super(message, 'DI_MISSING_METADATA');
    this.name = 'MissingDependencyMetadataError';
    this.targetName = targetName;
    this.expectedParamCount = expectedParamCount;
  }
}
