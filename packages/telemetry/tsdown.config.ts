import { defineConfig } from 'tsdown';
import { keepClassNames } from '../../tools/tsdown/keep-class-names.mjs';

export default defineConfig({
  plugins: [keepClassNames()],
  entry: {
    index: 'src/index.ts',
    'cls/index': 'src/cls/index.ts',
    'diagnostics/index': 'src/diagnostics/index.ts',
    'worker/index': 'src/worker/index.ts',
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
});
