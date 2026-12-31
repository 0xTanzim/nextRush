import { defineConfig } from 'tsdown';
import { keepClassNames } from '../../../tools/tsdown/keep-class-names.mjs';

export default defineConfig({
  plugins: [keepClassNames()],
  entry: ['src/index.ts', 'src/testing.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  minify: false,
  sourcemap: true,
  treeshake: true,
  target: 'node24',
  outDir: 'dist',
  outExtensions: () => ({ js: '.js', dts: '.d.ts' }),
  deps: {
    neverBundle: true,
  },
});
