import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/executor.ts',
    'src/settle.ts',
    'src/error.ts',
    'src/http.ts',
    'src/time.ts',
    'src/encoding.ts',
    'src/net.ts',
    'src/text.ts',
    'src/schema.ts',
    'src/thenable.ts',
    'src/metadata.ts',
    'src/route-path.ts',
  ],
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
