/**
 * @nextrush/dev - Commands Module Exports
 *
 * Re-exports all CLI commands.
 *
 * @packageDocumentation
 */

export { dev, type DevOptions } from './dev.js';
export { devCli, devHelp } from './dev-cli.js';

export { build, buildCli, buildHelp, type BuildOptions } from './build.js';

export { codemodCli, codemodHelp, runConsolidateImports, parseCodemodArgs } from './codemod.js';
export {
  inspectCli,
  inspectHelp,
  parseInspectArgs,
  runInspect,
  type InspectCliOptions,
} from './inspect.js';

export { generate, generateCli, generateHelp, type GeneratorType } from '../generators/index.js';
