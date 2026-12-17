import { defineConfig } from 'tsdown';
import { keepClassNames } from '../../tools/tsdown/keep-class-names.mjs';

export default defineConfig({
  plugins: [keepClassNames()],
  entry: {
    index: 'src/index.ts',
    otel: 'src/otel.ts',
    profiler: 'src/profiler.ts',
    cls: 'src/cls.ts',
    diagnostics: 'src/diagnostics.ts',
    worker: 'src/worker.ts',
  },
  format: ['esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  minify: false,
  target: 'es2025',
  outDir: 'dist',
  outExtensions: () => ({ js: '.js', dts: '.d.ts' }),
  splitting: false,
  treeshake: true,
  deps: { neverBundle: true },
});
