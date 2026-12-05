/**
 * @nextrush/dev - Configuration Utilities
 *
 * Configuration loading and defaults for the NextRush CLI.
 *
 * @packageDocumentation
 */

import { existsSync, getCwd, joinPath, readFileSync, resolvePath } from '../runtime/index.js';

/**
 * Default entry file candidates (checks .mts for serverless ESM and standard .ts)
 */
const DEFAULT_ENTRIES = [
  'src/index.mts',
  'src/index.ts',
  'src/main.mts',
  'src/main.ts',
  'src/app.mts',
  'src/app.ts',
  'src/server.mts',
  'src/server.ts',
  'index.mts',
  'index.ts',
  'main.mts',
  'main.ts',
  'app.mts',
  'app.ts',
  'server.mts',
  'server.ts',
];

export function findEntry(customCwd?: string): string {
  const cwd = customCwd ?? getCwd();

  try {
    const pkgPath = joinPath(cwd, 'package.json');
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath)) as Record<string, string | undefined>;

      const main = pkg.main ?? pkg.module;
      if (main) {
        if ((main.endsWith('.ts') || main.endsWith('.mts')) && existsSync(resolvePath(cwd, main))) {
          return main;
        }

        // If it's a .mjs file in dist, try to find corresponding .mts or .ts in src
        if (main.endsWith('.mjs')) {
          const mtsEntry = main.replace('dist/', 'src/').replace('.mjs', '.mts');
          if (existsSync(resolvePath(cwd, mtsEntry))) {
            return mtsEntry;
          }
          const tsEntry = main.replace('dist/', 'src/').replace('.mjs', '.ts');
          if (existsSync(resolvePath(cwd, tsEntry))) {
            return tsEntry;
          }
        }

        // If it's a .js file in dist, try to find corresponding .mts or .ts in src
        if (main.endsWith('.js')) {
          const mtsEntry = main.replace('dist/', 'src/').replace('.js', '.mts');
          if (existsSync(resolvePath(cwd, mtsEntry))) {
            return mtsEntry;
          }
          const tsEntry = main.replace('dist/', 'src/').replace('.js', '.ts');
          if (existsSync(resolvePath(cwd, tsEntry))) {
            return tsEntry;
          }
        }
      }
    }
  } catch {
    // Ignore errors, try defaults
  }

  for (const entry of DEFAULT_ENTRIES) {
    if (existsSync(resolvePath(cwd, entry))) {
      return entry;
    }
  }

  return 'src/index.ts';
}

/**
 * Deno-specific configuration for `nextrush dev`/`nextrush build`.
 */
export interface DenoConfig {
  /**
   * Extra Deno permission flags (e.g. `"--allow-write"`, `"--allow-read=./data"`,
   * `"--allow-ffi"`) to grant in addition to the CLI's default set
   * (`--allow-net --allow-read --allow-env`).
   *
   * These are merged into the defaults, deduplicated — they never replace them (see
   * the `dev-deno-permissions` spec, D1). Each value must begin with `--allow-` or
   * `--deny-`; an invalid value fails the command before Deno is spawned.
   *
   * Adding permissions (especially `--allow-all`) weakens Deno's sandbox — only add
   * what the application actually needs.
   */
  permissions?: string[];
}

export interface NextRushConfig {
  dev?: {
    entry?: string;
    port?: number;
    watch?: string[];
    env?: Record<string, string>;
    deno?: DenoConfig;
  };
  build?: {
    entry?: string;
    outDir?: string;
    target?: 'es2020' | 'es2021' | 'es2022' | 'esnext';
    sourcemap?: boolean;
    minify?: boolean;
    decoratorMetadata?: boolean;
    deno?: DenoConfig;
  };
}

export async function loadConfig(): Promise<NextRushConfig> {
  const cwd = getCwd();
  const configPath = joinPath(cwd, 'nextrush.config.ts');

  if (existsSync(configPath)) {
    try {
      // Dynamic import for config file — its shape is genuinely unknowable at compile time
      // (an arbitrary user-authored file), so `unknown` + a narrow default-export check is
      // the correct type, not `any`.
      const config = (await import(configPath)) as { default?: unknown } & Record<string, unknown>;
      return config.default ?? config;
    } catch {
      // Ignore import errors, use defaults
    }
  }

  try {
    const pkgPath = joinPath(cwd, 'package.json');
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath)) as Record<string, unknown>;
      if (pkg.nextrush) {
        return pkg.nextrush;
      }
    }
  } catch {
    // Ignore errors
  }

  return {};
}

function isTruthyCompilerFlag(value: unknown): boolean {
  return value === true;
}

/**
 * Options controlling {@link validateDecoratorConfig}'s failure mode.
 */
export interface ValidateDecoratorConfigOptions {
  /**
   * When `true`, throw an `Error` (instead of returning warnings) as soon as
   * a decorator-metadata mismatch is detected. Callers that need a fail-fast
   * preflight (e.g. `nextrush build`) opt in explicitly; the default (`false`)
   * preserves the existing warn-and-return-warnings behavior relied on by
   * `nextrush dev`'s warn-and-continue UX.
   */
  throwOnMismatch?: boolean;
}

/**
 * Validate tsconfig.json when decorators or decorator metadata are in use.
 * Returns warnings for invalid settings that would break decorators or metadata.
 *
 * NextRush v4.2 uses WeakMap decorators and `static readonly inject` (or compile-time
 * AST synthesis), so `experimentalDecorators: true` without `emitDecoratorMetadata: true`
 * is valid and produces zero warnings. Setting `emitDecoratorMetadata: true` without
 * `experimentalDecorators: true` is still invalid in TypeScript and emits a warning.
 */
export function validateDecoratorConfig(options: ValidateDecoratorConfigOptions = {}): string[] {
  const { throwOnMismatch = false } = options;
  const cwd = getCwd();
  const warnings: string[] = [];

  const tsconfigPath = joinPath(cwd, 'tsconfig.json');
  if (!existsSync(tsconfigPath)) {
    return warnings;
  }

  try {
    const raw = readFileSync(tsconfigPath);
    // Strip single-line comments for JSON parsing
    const stripped = raw.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    const tsconfig = JSON.parse(stripped) as { compilerOptions?: Record<string, unknown> };
    const co = tsconfig.compilerOptions ?? {};

    const hasExperimental = isTruthyCompilerFlag(co.experimentalDecorators);
    const hasEmit = isTruthyCompilerFlag(co.emitDecoratorMetadata);

    if (!hasExperimental && hasEmit) {
      warnings.push(
        'tsconfig.json missing "experimentalDecorators": true',
        'emitDecoratorMetadata requires experimentalDecorators: true to emit design:paramtypes.',
      );
    }
  } catch {
    // tsconfig exists but couldn't be parsed; SWC reads it natively via typescript API
  }

  if (throwOnMismatch && warnings.length > 0) {
    throw new Error(warnings.join('\n'));
  }

  return warnings;
}

export function getDefaultWatchPaths(): string[] {
  const cwd = getCwd();

  if (existsSync(resolvePath(cwd, 'src'))) {
    return ['src'];
  }

  return ['.'];
}
