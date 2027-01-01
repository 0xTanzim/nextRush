import { defineConfig } from 'tsdown';
import { keepClassNames } from '../../../tools/tsdown/keep-class-names.mjs';

export default defineConfig({
  plugins: [keepClassNames()],
  entry: {
    index: 'src/index.ts',
    class: 'src/class.ts',
    cls: 'src/cls.ts',
    propagation: 'src/propagation.ts',
    testing: 'src/testing.ts',
  },
  format: ['esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  platform: 'neutral',
  target: 'node24',
  outDir: 'dist',
  outExtensions: () => ({ js: '.js', dts: '.d.ts' }),
  deps: {
    neverBundle: true,
  },
});
