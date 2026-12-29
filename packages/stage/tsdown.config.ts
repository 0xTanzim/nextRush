import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: ['src/index.ts', 'src/exec.ts', 'src/meta.ts', 'src/policy.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  platform: 'neutral',
  target: 'es2024',
  outDir: 'dist',
  outExtensions: () => ({ js: '.js', dts: '.d.ts' }),
  deps: { neverBundle: true },
});
