import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { describe, expect, it } from 'vitest';
import { toFetchHandler } from '@nextrush/runtime/web';
import { createApp } from '../application';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REPO_ROOT = path.resolve(PKG_DIR, '../..');

async function measureEntryMetafile(entrySource: string, sourcefile: string) {
  const result = await esbuild.build({
    absWorkingDir: REPO_ROOT,
    stdin: {
      contents: entrySource,
      resolveDir: REPO_ROOT,
      sourcefile,
      loader: 'ts',
    },
    bundle: true,
    minify: true,
    treeShaking: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2024',
    conditions: ['nextrush-source', 'import', 'default'],
    external: ['node:*'],
    metafile: true,
    write: false,
  });

  const outMeta = Object.values(result.metafile.outputs)[0]!;
  return (pattern: RegExp): number =>
    Object.entries(outMeta.inputs)
      .filter(([file]) => pattern.test(file.replaceAll('\\', '/')))
      .reduce((sum, [, info]) => sum + info.bytesInOutput, 0);
}

describe('core fetch and stream bundle decoupling', () => {
  it('bundles 0 B of @nextrush/runtime/web, @nextrush/stream, @nextrush/adapter-node, PlanBuilder, and @nextrush/schema for plain @nextrush/core + @nextrush/router', async () => {
    const bytesFor = await measureEntryMetafile(
      `
        import { createApp } from './packages/core/src/index.ts';
        import { createRouter } from './packages/router/src/index.ts';
        const app = createApp({ router: createRouter() });
        app.get('/health', (c) => c.json({ ok: true }));
        export default app;
      `,
      'plain-core-router.entry.ts'
    );

    expect(
      bytesFor(
        /(?:packages\/runtime|@nextrush\/runtime)\/(?:src|dist)\/(?:web|web-context-base|web-runner|universal-runner|universal-context)\./
      )
    ).toBe(0);
    expect(bytesFor(/(?:packages\/stream|@nextrush\/stream)\//)).toBe(0);
    expect(bytesFor(/(?:packages\/adapters\/node|@nextrush\/adapter-node)\//)).toBe(0);
    expect(bytesFor(/plan-builder\./)).toBe(0);
    expect(bytesFor(/(?:packages\/schema|@nextrush\/schema)\//)).toBe(0);
  });

  it('bundles 0 B of @nextrush/runtime/web, @nextrush/stream, @nextrush/adapter-node, PlanBuilder, and @nextrush/schema for nextrush root createApp()', async () => {
    const bytesFor = await measureEntryMetafile(
      `
        import { createApp } from './packages/nextrush/src/index.ts';
        const app = createApp();
        app.get('/health', (c) => c.json({ ok: true }));
        export default app;
      `,
      'plain-nextrush-root.entry.ts'
    );

    expect(
      bytesFor(
        /(?:packages\/runtime|@nextrush\/runtime)\/(?:src|dist)\/(?:web|web-context-base|web-runner|universal-runner|universal-context)\./
      )
    ).toBe(0);
    expect(bytesFor(/(?:packages\/stream|@nextrush\/stream)\//)).toBe(0);
    expect(bytesFor(/(?:packages\/adapters\/node|@nextrush\/adapter-node)\//)).toBe(0);
    expect(bytesFor(/plan-builder\./)).toBe(0);
    expect(bytesFor(/(?:packages\/schema|@nextrush\/schema)\//)).toBe(0);
  });

  it('removes app.fetch and app.request from Application while toFetchHandler(app) handles Web Request -> Response cleanly', async () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.get('/hello/:name', (ctx) => {
      ctx.json({ greeting: `hi ${ctx.params.name}` });
    });

    expect('fetch' in app).toBe(false);
    expect('request' in app).toBe(false);
    expect((app as unknown as Record<string, unknown>).fetch).toBeUndefined();
    expect((app as unknown as Record<string, unknown>).request).toBeUndefined();

    const handler = toFetchHandler(app);
    const res = await handler(new Request('http://localhost/hello/world'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ greeting: 'hi world' });
    await app.close();
  });
});
