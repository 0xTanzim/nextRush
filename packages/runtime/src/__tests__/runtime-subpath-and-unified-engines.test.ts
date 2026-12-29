import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { describe, expect, it, vi } from 'vitest';
import {
  GET_RESPONSE_HEADER_KEY,
  OUTGOING_RESPONSE,
  REMOVE_RESPONSE_HEADER_KEY,
} from '@nextrush/http-codec/symbols';

const here = dirname(fileURLToPath(import.meta.url));
const runtimePkgDir = resolve(here, '..', '..');
const repoRoot = resolve(runtimePkgDir, '..', '..');

type RuntimeCoreModule = typeof import('../core');
type RuntimeWebModule = typeof import('../web');

async function loadCoreModule(): Promise<RuntimeCoreModule> {
  return (await import('../core')) as RuntimeCoreModule;
}

async function loadWebModule(): Promise<RuntimeWebModule> {
  return (await import('../web')) as RuntimeWebModule;
}

function buildWorkspaceResolveMap(root: string): Map<string, string> {
  const map = new Map<string, string>();
  const scan = (dir: string, depth: number): void => {
    if (depth > 2 || !existsSync(dir)) return;
    for (const entry of readdirSync(dir)) {
      if (entry === 'node_modules' || entry === 'dist' || entry === '.turbo') continue;
      const full = join(dir, entry);
      if (!statSync(full).isDirectory()) continue;
      const pkgJsonPath = join(full, 'package.json');
      if (existsSync(pkgJsonPath)) {
        const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as {
          name?: string;
          main?: string;
          exports?: Record<
            string,
            string | { 'nextrush-source'?: string; import?: string; default?: string }
          >;
        };
        if (pkg.name && pkg.exports && typeof pkg.exports === 'object') {
          for (const [subpath, target] of Object.entries(pkg.exports)) {
            const importRel =
              typeof target === 'string' ? target : (target.import ?? target.default);
            const srcRel = typeof target === 'string' ? target : target['nextrush-source'];
            const distAbs = importRel ? resolve(full, importRel) : undefined;
            const resolved =
              distAbs && existsSync(distAbs)
                ? distAbs
                : srcRel
                  ? resolve(full, srcRel)
                  : undefined;
            if (resolved) {
              const key =
                subpath === '.' ? pkg.name : `${pkg.name}/${subpath.replace(/^\.\//, '')}`;
              map.set(key, resolved);
            }
          }
        }
      }
      scan(full, depth + 1);
    }
  };
  scan(join(root, 'packages'), 0);
  return map;
}

describe('strict 3-subpath exports contract in @nextrush/runtime', () => {
  it('exposes ./core, ./server, and ./web subpaths and retires the root barrel', () => {
    const pkg = JSON.parse(readFileSync(join(runtimePkgDir, 'package.json'), 'utf8')) as {
      main?: string;
      module?: string;
      types?: string;
      exports?: Record<string, { 'nextrush-source'?: string; types?: string; import?: string }>;
    };

    expect(pkg.exports).toBeDefined();
    expect(pkg.exports?.['.']).toBeUndefined();
    expect(pkg.main).toBeUndefined();
    expect(pkg.module).toBeUndefined();
    expect(pkg.types).toBeUndefined();

    expect(pkg.exports?.['./core']).toEqual({
      'nextrush-source': './src/core.ts',
      types: './dist/core.d.ts',
      import: './dist/core.js',
    });
    expect(pkg.exports?.['./server']).toEqual({
      'nextrush-source': './src/server.ts',
      types: './dist/server.d.ts',
      import: './dist/server.js',
    });
    expect(pkg.exports?.['./web']).toEqual({
      'nextrush-source': './src/web.ts',
      types: './dist/web.d.ts',
      import: './dist/web.js',
    });

    expect(existsSync(join(runtimePkgDir, 'src', 'index.ts'))).toBe(false);
    expect(existsSync(join(runtimePkgDir, 'src', 'core.ts'))).toBe(true);
    expect(existsSync(join(runtimePkgDir, 'src', 'server.ts'))).toBe(true);
    expect(existsSync(join(runtimePkgDir, 'src', 'web.ts'))).toBe(true);
  });
});

describe('unified ResponseState engine', () => {
  it('supports set/append/get/delete, multi-value Set-Cookie, CRLF/NUL guards, and single-header fast path', async () => {
    const { ResponseState } = await loadCoreModule();
    const state = new ResponseState();

    expect(state.hasExtraHeaders()).toBe(false);
    expect(state.extraHeaderCount()).toBe(0);

    // Single-header fast path: one scalar extra header without HeaderList promotion
    expect(state.set('X-Request-Id', 'req-1')).toBe(true);
    expect(state.get('x-request-id')).toBe('req-1');
    expect(state.getHeader('X-REQUEST-ID')).toBe('req-1');
    expect(state.has('x-request-id')).toBe(true);
    expect(state.extraHeaderCount()).toBe(1);
    expect(state.extraHeaders()).toEqual([['X-Request-Id', 'req-1']]);

    // Overwrite single header in place
    expect(state.set('x-request-id', 'req-2')).toBe(true);
    expect(state.get('X-Request-Id')).toBe('req-2');
    expect(state.extraHeaderCount()).toBe(1);

    // Delete single header returns to empty state
    expect(state.delete('X-Request-Id')).toBe(true);
    expect(state.get('x-request-id')).toBeUndefined();
    expect(state.hasExtraHeaders()).toBe(false);

    // Append and multi-value Set-Cookie preservation in write order
    state.set('X-Trace', 't-1');
    state.append('Vary', 'Accept-Encoding');
    state.append('Vary', 'Origin');
    state.set('Set-Cookie', 'a=1; Path=/');
    state.append('Set-Cookie', 'b=2; HttpOnly');
    expect(state.getAll('vary')).toEqual(['Accept-Encoding', 'Origin']);
    expect(state.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; HttpOnly']);

    // CRLF and NUL injection guards reject unsafe header names and values
    expect(() => state.set('X-Bad\r\nInject', 'ok')).toThrow();
    expect(() => state.set('X-Bad', 'val\r\nSet-Cookie: evil=1')).toThrow();
    expect(() => state.append('X-Null', 'abc\0def')).toThrow();

    // Flush locks mutations while validation still runs first
    state.setBody('hello', 'text/plain;charset=UTF-8');
    expect(state.flush(() => {})).toBe(true);
    expect(state.flush(() => {})).toBe(false);
    expect(state.set('X-Late', 'ignored')).toBe(false);
    expect(state.append('X-Late', 'ignored')).toBe(false);
    expect(state.delete('X-Trace')).toBe(false);
    expect(() => state.set('X-Late', 'bad\r\nheader')).toThrow();
  });

  it('enforces 204 and 304 bodyless responses and snapshots headers via SNAPSHOT_RESPONSE_HEADERS_KEY with zero dual state on SlimWebContext', async () => {
    const { ResponseState, SNAPSHOT_RESPONSE_HEADERS_KEY } = await loadCoreModule();
    const { SlimWebContext, WebContextBase } = await loadWebModule();

    expect(SlimWebContext).toBe(WebContextBase);

    class TestWebContext extends SlimWebContext {
      constructor(req: Request) {
        super(req, '127.0.0.1', 'edge');
      }
    }

    // 204 and 304 bodyless enforcement
    for (const status of [204, 304] as const) {
      const ctx = new TestWebContext(new Request('http://localhost/empty'));
      ctx.status = status;
      ctx.send('should be stripped');
      const res = ctx.getResponse();
      expect(res.status).toBe(status);
      expect(await res.text()).toBe('');
    }

    // Single ResponseState backing SlimWebContext (no dual fastHeaders vs OutgoingResponse divergence)
    const ctx = new TestWebContext(new Request('http://localhost/unified'));
    ctx.set('X-One', 'alpha');
    ctx.set('Set-Cookie', 's=1');
    ctx.set('Set-Cookie', 's=2');
    ctx.status = 201;
    ctx.json({ ok: true });

    const outgoing = ctx[OUTGOING_RESPONSE];
    expect(outgoing).toBeInstanceOf(ResponseState);
    expect(ctx[GET_RESPONSE_HEADER_KEY]('x-one')).toBe('alpha');
    expect(outgoing.getHeader('x-one')).toBe('alpha');
    expect(outgoing.status).toBe(201);

    const snapshot = (
      ctx as unknown as Record<symbol, () => Record<string, string>>
    )[SNAPSHOT_RESPONSE_HEADERS_KEY]!();
    expect(snapshot['x-one']).toBe('alpha');
    expect(snapshot['content-type']).toBe('application/json');

    ctx[REMOVE_RESPONSE_HEADER_KEY]('x-one');
    expect(outgoing.getHeader('x-one')).toBeUndefined();
    expect(ctx[GET_RESPONSE_HEADER_KEY]('x-one')).toBeUndefined();

    const response = ctx.getResponse();
    expect(response.status).toBe(201);
    expect(response.headers.get('x-one')).toBeNull();
    expect(response.headers.getSetCookie()).toEqual(['s=1', 's=2']);
    expect(await response.json()).toEqual({ ok: true });
  });
});

describe('unified settleDispatch engine', () => {
  it('handles sync return, async resolve, sync throw, and async reject while cancelling deadlines on every exit', async () => {
    const { DeadlineScheduler, settleDispatch } = await loadCoreModule();
    const scheduler = new DeadlineScheduler();

    try {
      // 1. Sync return
      const syncCtx = { responded: true, status: 200 };
      const syncFlush = vi.fn(() => 'sync-ok');
      const syncOut = await settleDispatch(
        syncCtx,
        () => undefined,
        {
          flush: syncFlush,
          onError: () => 'err',
          onTimeout: () => 'timeout',
        },
        { scheduler, timeoutMs: 200, allowSync: true }
      );
      expect(syncOut).toBe('sync-ok');
      expect(syncFlush).toHaveBeenCalledTimes(1);
      expect(scheduler.activeCount).toBe(0);

      // 2. Async resolve
      const asyncCtx = { responded: false, status: 200 };
      const asyncOut = await settleDispatch(
        asyncCtx,
        async () => {
          await new Promise((r) => setTimeout(r, 10));
          asyncCtx.responded = true;
        },
        {
          flush: () => 'async-ok',
          onError: () => 'err',
          onTimeout: () => 'timeout',
        },
        { scheduler, timeoutMs: 500 }
      );
      expect(asyncOut).toBe('async-ok');
      expect(scheduler.activeCount).toBe(0);

      // 3. Sync throw
      const syncErrOut = await settleDispatch(
        { responded: false, status: 200 },
        () => {
          throw new Error('sync boom');
        },
        {
          flush: () => 'ok',
          onError: (err) => `caught:${(err as Error).message}`,
          onTimeout: () => 'timeout',
        },
        { scheduler, timeoutMs: 500 }
      );
      expect(syncErrOut).toBe('caught:sync boom');
      expect(scheduler.activeCount).toBe(0);

      // 4. Async reject
      const asyncErrOut = await settleDispatch(
        { responded: false, status: 200 },
        async () => {
          await new Promise((r) => setTimeout(r, 5));
          throw new Error('async boom');
        },
        {
          flush: () => 'ok',
          onError: (err) => `caught:${(err as Error).message}`,
          onTimeout: () => 'timeout',
        },
        { scheduler, timeoutMs: 500 }
      );
      expect(asyncErrOut).toBe('caught:async boom');
      expect(scheduler.activeCount).toBe(0);
    } finally {
      scheduler.dispose();
    }
  });

  it('enforces 50ms timeout to 504 via shared DeadlineScheduler and post-commit single-flush immutability', async () => {
    const { DeadlineScheduler, settleDispatch } = await loadCoreModule();
    const scheduler = new DeadlineScheduler();

    try {
      let releaseLate!: () => void;
      const latePromise = new Promise<void>((r) => {
        releaseLate = r;
      });
      const triggerTimeout = vi.fn();
      const flush = vi.fn(() => 200);
      const onError = vi.fn(() => 500);
      const onTimeout = vi.fn(() => 504);

      const status = await settleDispatch(
        { responded: false, status: 200, triggerTimeout },
        latePromise,
        { flush, onError, onTimeout },
        { scheduler, timeoutMs: 50 }
      );

      expect(status).toBe(504);
      expect(triggerTimeout).toHaveBeenCalledTimes(1);
      expect(onTimeout).toHaveBeenCalledTimes(1);
      expect(flush).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
      expect(scheduler.activeCount).toBe(0);

      // Late resolution after timeout must never trigger a second flush
      releaseLate();
      await new Promise((r) => setTimeout(r, 15));
      expect(flush).not.toHaveBeenCalled();
      expect(onTimeout).toHaveBeenCalledTimes(1);
    } finally {
      scheduler.dispose();
    }
  });

  it('handles mid-flight client abort, cancels deadline timer, and prevents post-abort flush', async () => {
    const { DeadlineScheduler, settleDispatch } = await loadCoreModule();
    const scheduler = new DeadlineScheduler();

    try {
      const ac = new AbortController();
      let finishHandler!: () => void;
      const pending = new Promise<void>((r) => {
        finishHandler = r;
      });
      const flush = vi.fn(() => 'flushed');
      const onTimeout = vi.fn(() => 'timed-out');
      const onAbort = vi.fn(() => 'aborted-499');

      const settledPromise = settleDispatch(
        { responded: false, status: 200 },
        pending,
        {
          flush,
          onError: () => 'err',
          onTimeout,
        },
        {
          scheduler,
          timeoutMs: 500,
          signal: ac.signal,
          onAbort,
        }
      );

      setTimeout(() => ac.abort(new Error('client disconnect')), 10);
      const result = await settledPromise;
      expect(result).toBe('aborted-499');
      expect(onAbort).toHaveBeenCalledTimes(1);
      expect(flush).not.toHaveBeenCalled();
      expect(onTimeout).not.toHaveBeenCalled();
      expect(scheduler.activeCount).toBe(0);

      // Late handler resolve after abort must remain a no-op
      finishHandler();
      await new Promise((r) => setTimeout(r, 15));
      expect(flush).not.toHaveBeenCalled();
    } finally {
      scheduler.dispose();
    }
  });
});

describe('unified BodyTransport and WebBodyTransport security invariants', () => {
  it('enforces 413 on cached and concurrent mixed-limit calls, 415 on non-identity Content-Encoding while buffer() preserves raw gzip bytes, RequestAbortedError, and BodyConsumedError', async () => {
    const {
      BodyConsumedError,
      BodyTooLargeError,
      BodyTransport,
      RequestAbortedError,
    } = await loadCoreModule();
    const { WebBodyTransport } = await loadWebModule();

    expect(Object.getPrototypeOf(WebBodyTransport)).toBe(BodyTransport);

    // 1. Concurrent mixed-limit calls + cached limit enforcement
    const payload = new Uint8Array(2048).fill(0x61);
    const mixedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(payload.subarray(0, 1024));
        setTimeout(() => {
          controller.enqueue(payload.subarray(1024));
          controller.close();
        }, 5);
      },
    });
    const reqMixed = new Request('http://localhost/upload', {
      method: 'POST',
      body: mixedStream,
      duplex: 'half',
    } as RequestInit);
    const transport = new WebBodyTransport(reqMixed);
    const [largeRes, smallRes] = await Promise.allSettled([
      transport.buffer(1_048_576),
      transport.buffer(1024),
    ]);
    expect(largeRes.status).toBe('fulfilled');
    if (largeRes.status === 'fulfilled') {
      expect(largeRes.value.byteLength).toBe(2048);
    }
    expect(smallRes.status).toBe('rejected');
    if (smallRes.status === 'rejected') {
      expect(smallRes.reason).toBeInstanceOf(BodyTooLargeError);
      expect((smallRes.reason as { status: number }).status).toBe(413);
    }
    // Cached buffer read with tighter limit must also reject with 413
    await expect(transport.buffer(512)).rejects.toBeInstanceOf(BodyTooLargeError);

    // 2. Non-identity Content-Encoding: 415 on text()/json(), raw bytes preserved on buffer()
    const gzipBytes = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0x01, 0x02, 0x03]);
    const gzipReq = new Request('http://localhost/gzip', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-encoding': 'gzip',
      },
      body: gzipBytes,
    });
    const gzipTransport = new WebBodyTransport(gzipReq);
    await expect(gzipTransport.text()).rejects.toMatchObject({
      status: 415,
      code: 'UNSUPPORTED_CONTENT_ENCODING',
    });
    await expect(gzipTransport.json()).rejects.toMatchObject({
      status: 415,
      code: 'UNSUPPORTED_CONTENT_ENCODING',
    });
    const rawBuf = await gzipTransport.buffer();
    expect(Array.from(rawBuf)).toEqual(Array.from(gzipBytes));

    // 3. BodyConsumedError after stream() consumption
    const consumedReq = new Request('http://localhost/stream', {
      method: 'POST',
      body: 'hello',
    });
    const consumedTransport = new WebBodyTransport(consumedReq);
    const stream = consumedTransport.stream();
    expect(stream).toBeDefined();
    await expect(consumedTransport.buffer()).rejects.toBeInstanceOf(BodyConsumedError);

    // 4. RequestAbortedError contract
    const abortErr = new RequestAbortedError();
    expect(abortErr.code).toBe('REQUEST_ABORTED');
    expect(abortErr.status).toBe(400);
  });
});

describe('cross-runtime esbuild bundle isolation', () => {
  it('bundles 0 B of @nextrush/runtime/web in @nextrush/adapter-node and 0 B of @nextrush/runtime/server in @nextrush/adapter-edge', async () => {
    const resolveMap = buildWorkspaceResolveMap(repoRoot);
    const workspacePlugin: esbuild.Plugin = {
      name: 'nextrush-workspace-isolation',
      setup(build) {
        build.onResolve({ filter: /^(nextrush|@nextrush\/.+)$/ }, (args) => {
          const hit = resolveMap.get(args.path);
          return hit ? { path: hit } : undefined;
        });
      },
    };

    const nodeBuild = await esbuild.build({
      absWorkingDir: repoRoot,
      stdin: {
        contents:
          "export { createHandler, serve, createNodeContext, NodeBodySource } from '@nextrush/adapter-node';",
        resolveDir: repoRoot,
        sourcefile: 'node-isolation.entry.ts',
        loader: 'ts',
      },
      bundle: true,
      minify: true,
      treeShaking: true,
      write: false,
      metafile: true,
      format: 'esm',
      platform: 'node',
      target: 'es2024',
      external: ['node:*'],
      plugins: [workspacePlugin],
    });

    const nodeRuntimeInputs = Object.keys(nodeBuild.metafile.inputs).filter((k) =>
      k.includes('packages/runtime/')
    );
    expect(nodeRuntimeInputs.length).toBeGreaterThan(0);
    expect(nodeRuntimeInputs.some((k) => k.endsWith('/index.ts') || k.endsWith('/index.js'))).toBe(
      false
    );
    expect(
      nodeRuntimeInputs.some(
        (k) =>
          k.includes('packages/runtime/src/web') ||
          k.includes('packages/runtime/dist/web') ||
          k.includes('web-context-base') ||
          k.includes('slim-web-context') ||
          k.includes('web-runner') ||
          k.includes('native-routes') ||
          k.includes('universal-runner') ||
          k.includes('universal-context') ||
          k.includes('web-body-transport')
      )
    ).toBe(false);

    const edgeBuild = await esbuild.build({
      absWorkingDir: repoRoot,
      stdin: {
        contents:
          "export { createFetchHandler, createEdgeContext, EdgeContext } from '@nextrush/adapter-edge';",
        resolveDir: repoRoot,
        sourcefile: 'edge-isolation.entry.ts',
        loader: 'ts',
      },
      bundle: true,
      minify: true,
      treeShaking: true,
      write: false,
      metafile: true,
      format: 'esm',
      platform: 'neutral',
      target: 'es2024',
      plugins: [workspacePlugin],
    });

    const edgeRuntimeInputs = Object.keys(edgeBuild.metafile.inputs).filter((k) =>
      k.includes('packages/runtime/')
    );
    expect(edgeRuntimeInputs.length).toBeGreaterThan(0);
    expect(edgeRuntimeInputs.some((k) => k.endsWith('/index.ts') || k.endsWith('/index.js'))).toBe(
      false
    );
    expect(
      edgeRuntimeInputs.some(
        (k) =>
          k.includes('packages/runtime/src/server') ||
          k.includes('packages/runtime/dist/server') ||
          k.includes('load-shedder') ||
          k.includes('graceful-shutdown') ||
          k.includes('server-error')
      )
    ).toBe(false);
  }, 30_000);
});
