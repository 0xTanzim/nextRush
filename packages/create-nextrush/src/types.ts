export type Style = 'functional' | 'class-based' | 'full';

export type Runtime = 'node' | 'bun' | 'deno';

export type MiddlewarePreset = 'minimal' | 'api' | 'full';

export type PackageManager = 'pnpm' | 'npm' | 'yarn' | 'bun';

export type Preset = 'production';

export type Example = 'secure-api';

export interface ProjectOptions {
  readonly name: string;
  readonly directory: string;
  readonly style: Style;
  readonly runtime: Runtime;
  readonly middleware: MiddlewarePreset;
  readonly packageManager: PackageManager;
  readonly git: boolean;
  readonly install: boolean;
  readonly preset?: Preset;
  readonly example?: Example;
  readonly workspace?: boolean;
}

export type FileMap = Map<string, string>;

export interface ParsedArgs {
  readonly directory?: string;
  readonly style?: Style;
  readonly runtime?: Runtime;
  readonly middleware?: MiddlewarePreset;
  readonly packageManager?: PackageManager;
  readonly install: boolean;
  readonly installExplicit: boolean;
  readonly git: boolean;
  readonly gitExplicit: boolean;
  readonly yes: boolean;
  readonly help: boolean;
  readonly version: boolean;
  readonly json: boolean;
  readonly dryRun: boolean;
  readonly overwrite: boolean;
  readonly offline: boolean;
  readonly skipRuntimeCheck: boolean;
  readonly preset?: Preset;
  readonly example?: Example;
  readonly workspace?: boolean;
}

export interface CliErrorPayload {
  readonly code: string;
  readonly message: string;
  readonly remediation: string;
}

export interface DependencySet {
  readonly dependencies: Record<string, string>;
  readonly devDependencies: Record<string, string>;
}
