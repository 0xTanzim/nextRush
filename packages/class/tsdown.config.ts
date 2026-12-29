import { defineConfig } from 'tsdown';
import { keepClassNames } from '../../tools/tsdown/keep-class-names.mjs';
import { addNodePrefix } from '../../tools/tsdown/node-prefix.mjs';

export default defineConfig({
  // Restore class names in the emitted chunk: `err.name` is public API, and rolldown's
  // `var X = class X` shape is renamed by downstream esbuild transforms.
  // See tools/tsdown/keep-class-names.mjs.
  plugins: [keepClassNames()],
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  target: 'node24',
  outDir: 'dist',
  // Keep the published entry shape (./dist/index.js + ./dist/index.d.ts) exactly as
  // package.json declares it — tsdown otherwise emits .mjs/.d.mts.
  outExtensions: () => ({ js: '.js', dts: '.d.ts' }),
  treeshake: true,
  minify: false,
  splitting: false,
  async onSuccess() {
    await addNodePrefix(import.meta.dirname);
  },
  deps: {
    neverBundle: [
      '@nextrush/core',
      '@nextrush/core/compiler',
      '@nextrush/di',
      '@nextrush/errors',
      '@nextrush/router',
      '@nextrush/types',
    ],
  },
});
