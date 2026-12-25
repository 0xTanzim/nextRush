import { describe, expect, it, vi } from 'vitest';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { DISPATCH_SETTLED_SYNC } from '@nextrush/stage-meta';
import type { Logger } from '@nextrush/types';
import { createWebRunner, type WebRunnerApp, type WebRunnerContext } from '../web-runner';

class SyncContext {
  readonly method = 'GET' as const;
  readonly path = '/';
  status = 200;
  responded = false;
  body: unknown;
  timeoutTriggered = 0;

  triggerTimeout(): void {
    this.timeoutTriggered += 1;
  }

  json(data: unknown): void {
    this.body = data;
    this.responded = true;
  }

  getResponse(): Response {
    return new Response(JSON.stringify(this.body ?? null), {
      status: this.status,
      headers: { 'content-type': 'application/json' },
    });
  }
}

type TestCtx = WebRunnerContext & SyncContext;

const logger: Logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };

function makeApp(
  dispatch: (ctx: TestCtx) => Promise<void>,
  syncDispatchSafe: boolean
): WebRunnerApp<(ctx: TestCtx) => Promise<void>> {
  return {
    isReady: true,
    isProduction: true,
    logger,
    compile: () => ({ syncDispatchSafe }),
    ready: () => Promise.resolve(),
    start: () => undefined,
    callback: () => async (ctx: TestCtx) => {
      await dispatch(ctx);
    },
  };
}

function runnerFor(app: WebRunnerApp<(ctx: TestCtx) => Promise<void>>, timeout = 30) {
  const ctx = new SyncContext() as unknown as TestCtx;
  const runner = createWebRunner<TestCtx>(app as never, {
    label: 'test',
    timeout,
    makeContext: () => ctx,
  });
  return { runner, ctx };
}

describe('Web runner — synchronous answer path', () => {
  it('returns the Response itself when the dispatch settled synchronously', () => {
    const app = makeApp(
      (ctx) => {
        ctx.json({ ok: true });
        (ctx as unknown as Record<symbol, boolean>)[DISPATCH_SETTLED_SYNC] = true;
        return Promise.resolve();
      },
      true
    );
    const { runner } = runnerFor(app);

    const result = runner(new Request('http://localhost/'), undefined);

    expect(result).toBeInstanceOf(Response);
    expect(typeof (result as Promise<Response>).then).toBe('undefined');
  });

  it('answers the not-found body on the synchronous path', () => {
    const app = makeApp(
      (ctx) => {
        ctx.status = 404;
        (ctx as unknown as Record<symbol, boolean>)[DISPATCH_SETTLED_SYNC] = true;
        return Promise.resolve();
      },
      true
    );
    const { runner } = runnerFor(app);

    const result = runner(new Request('http://localhost/'), undefined) as Response;

    expect(result.status).toBe(404);
  });

  it('returns a promise when the application is not synchronous-safe', async () => {
    const app = makeApp(
      (ctx) => {
        ctx.json({ ok: true });
        (ctx as unknown as Record<symbol, boolean>)[DISPATCH_SETTLED_SYNC] = true;
        return Promise.resolve();
      },
      false
    );
    const { runner } = runnerFor(app);

    const result = runner(new Request('http://localhost/'), undefined);

    expect(typeof (result as Promise<Response>).then).toBe('function');
    await expect(result).resolves.toBeInstanceOf(Response);
  });

  it('returns a promise when the dispatch did not settle synchronously', async () => {
    const app = makeApp(async (ctx) => {
      await Promise.resolve();
      ctx.json({ ok: true });
    }, true);
    const { runner } = runnerFor(app);

    const result = runner(new Request('http://localhost/'), undefined);

    expect(typeof (result as Promise<Response>).then).toBe('function');
    await expect(result).resolves.toBeInstanceOf(Response);
  });

  it('returns bare Response on strict RESOLVED_PROMISE identity even with timeout > 0 and settles 50 uneven async calls without leaks', async () => {
    const appSync: WebRunnerApp<(ctx: TestCtx) => Promise<void>> = {
      isReady: true,
      isProduction: true,
      logger,
      compile: () => ({ syncDispatchSafe: false }),
      ready: () => Promise.resolve(),
      start: () => undefined,
      callback: () => (ctx: TestCtx) => {
        ctx.json({ sync: true });
        return RESOLVED_PROMISE;
      },
    };
    const syncCtx = new SyncContext() as unknown as TestCtx;
    const syncRunner = createWebRunner<TestCtx>(appSync as never, {
      label: 'test',
      timeout: 5_000,
      makeContext: () => syncCtx,
    });
    const syncRes = syncRunner(new Request('http://localhost/'), undefined);
    expect(syncRes).toBeInstanceOf(Response);
    expect(typeof (syncRes as Promise<Response>).then).toBe('undefined');

    let seq = 0;
    const asyncApp: WebRunnerApp<(ctx: TestCtx) => Promise<void>> = {
      isReady: true,
      isProduction: true,
      logger,
      ready: () => Promise.resolve(),
      start: () => undefined,
      callback: () => async (ctx: TestCtx) => {
        const myId = (ctx as unknown as { reqId: number }).reqId;
        await new Promise((r) => setTimeout(r, (myId * 3) % 17));
        ctx.json({ id: myId });
      },
    };
    const concurrentRunner = createWebRunner<TestCtx>(asyncApp as never, {
      label: 'test',
      timeout: 5_000,
      makeContext: (req) => {
        const ctx = new SyncContext() as unknown as TestCtx & { reqId: number; bodyLength: number };
        ctx.reqId = Number(new URL(req.url).searchParams.get('id') ?? seq++);
        (ctx as unknown as { bodyLength: number }).bodyLength = ctx.reqId % 2 === 0 ? 16 : 0;
        return ctx;
      },
    });

    const responses = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        Promise.resolve(concurrentRunner(new Request(`http://localhost/?id=${i}`), undefined))
      )
    );
    const payloads = await Promise.all(responses.map((r) => r.json() as Promise<{ id: number }>));
    expect(payloads.map((p) => p.id)).toEqual(Array.from({ length: 50 }, (_, i) => i));
    await new Promise((r) => setTimeout(r, 150));
    const timeouts = process.getActiveResourcesInfo().filter((r) => r === 'Timeout');
    expect(timeouts.length).toBeLessThanOrEqual(1);
  });
});
