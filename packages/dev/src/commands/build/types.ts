export const VALID_TARGETS = new Set(['es2020', 'es2021', 'es2022', 'esnext']);

export interface BuildOptions {
  entry?: string;
  outDir?: string;
  target?: 'es2020' | 'es2021' | 'es2022' | 'esnext';
  sourcemap?: boolean;
  minify?: boolean;
  /** Emit decorator metadata (required for DI) */
  decoratorMetadata?: boolean;
  dts?: boolean;
  clean?: boolean;
  cache?: boolean;
  /** Emit serverless deployment artifacts (companion package.json, index.mjs bridge) */
  serverless?: boolean;
  verbose?: boolean;
}
