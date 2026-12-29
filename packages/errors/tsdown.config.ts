import { defineConfig } from 'tsdown';
import { keepClassNames } from '../../tools/tsdown/keep-class-names.mjs';

export default defineConfig({
  // Restore class names in the emitted chunk: `err.name` is public API, and rolldown's
  // `var X = class X` shape is renamed by downstream esbuild transforms.
  // See tools/tsdown/keep-class-names.mjs.
  plugins: [keepClassNames()],
  entry: {
    index: 'src/index.ts',
    catalog: 'src/catalog.ts',
    capabilities: 'src/capabilities.ts',
    structured: 'src/structured.ts',
    http: 'src/http-errors.ts',
    operator: 'src/operator.ts',
    validation: 'src/validation.ts',
  },
  format: ['esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  // Transport-agnostic error model — keep the bundle platform-neutral.
  platform: 'neutral',
  target: 'node24',
  outDir: 'dist',
  // Keep the published entry shape (./dist/index.js + ./dist/index.d.ts) exactly as
  // package.json declares it — tsdown otherwise emits .mjs/.d.mts.
  outExtensions: () => ({ js: '.js', dts: '.d.ts' }),
  deps: {
    neverBundle: true,
  },
});
