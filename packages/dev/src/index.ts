/**
 * @nextrush/dev - Development Tools for NextRush
 *
 * Development server and build tools with multi-runtime support.
 * Works across Node.js, Bun, and Deno.
 *
 * @packageDocumentation
 *
 * @example CLI Usage
 * ```bash
 * # Start development server
 * nextrush dev
 * nextrush dev ./src/app.ts --port 4000
 *
 * # Build for production
 * nextrush build
 * nextrush build --minify --outDir dist
 * ```
 *
 * @example Programmatic Usage
 * ```typescript
 * import { dev, build } from '@nextrush/dev';
 *
 * // Start dev server
 * await dev('./src/index.ts', { port: 8080 });
 *
 * // Build for production
 * await build('./src/index.ts', { outDir: 'dist', minify: true });
 * ```
 */

export { cli, legacyDevCli } from './cli.js';

export {
    build,
    buildCli,
    buildHelp,
    dev,
    devCli,
    devHelp,
    type BuildOptions,
    type DevOptions
} from './commands/index.js';

export {
    detectRuntime,
    getRuntimeExecutable,
    getRuntimeInfo,
    isBun,
    isDeno,
    isNode,
    type Runtime,
    type RuntimeInfo
} from './runtime/index.js';

export {
    findEntry,
    getDefaultWatchPaths,
    loadConfig,
    type NextRushConfig
} from './utils/config.js';

export {
    GENERATOR_TYPES,
    generate,
    generateAdapter,
    generateCli,
    generateHelp,
    type GeneratorType
} from './generators/index.js';

// Serverless Static Checks (Issue #75)
export {
    detectTopLevelAwait,
    formatTopLevelAwaitWarning,
    type TopLevelAwaitCheckResult
} from './checker/serverless-check.js';
