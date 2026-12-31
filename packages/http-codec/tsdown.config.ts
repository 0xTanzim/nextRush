import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/als.ts',
    'src/http.ts',
    'src/json.ts',
    'src/net.ts',
    'src/encoding.ts',
    'src/time.ts',
    'src/thenable.ts',
    'src/text.ts',
    'src/metadata.ts',
    'src/symbols.ts',
    'src/redact.ts',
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
