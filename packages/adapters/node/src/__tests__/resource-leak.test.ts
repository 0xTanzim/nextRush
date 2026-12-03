import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { createNodeContext, serve, type NodeContext, type ServerInstance } from '../adapter';

setFlagsFromString('--expose_gc');
const runGc = runInNewContext('gc') as () => void;

let activeServer: ServerInstance | undefined;

afterEach(async () => {
  if (activeServer) {
    await activeServer.close();
    activeServer = undefined;
  }
});

function countResource(resources: readonly string[], prefix: string): number {
  let n = 0;
  for (const r of resources) {
    if (r === prefix || r.startsWith(prefix)) n += 1;
  }
  return n;
}

describe('Wave 4 leak gate — timer/AbortSignal WeakRef & active resource stability', () => {
  it('collects NodeContext & AbortSignal references via GC and leaks zero Timeout handles across 500 dispatches and server lifecycles', async () => {
    const contextRefs: WeakRef<NodeContext>[] = [];
    const signalRefs: WeakRef<AbortSignal>[] = [];

    const router = createRouter();
    router.get('/ok', (ctx) => ctx.json({ ok: true }));
    router.get('/signal/:id', async (ctx) => {
      const refCtx = ctx as NodeContext;
      contextRefs.push(new WeakRef(refCtx));
      signalRefs.push(new WeakRef(ctx.signal));
      await new Promise((r) => setTimeout(r, 1));
      if (!ctx.responded) ctx.json({ id: ctx.params.id });
    });

    const app = createApp({ router });
    const baseTimeouts = countResource(process.getActiveResourcesInfo(), 'Timeout');

    activeServer = await serve(app, {
      port: 0,
      timeout: 5_000,
      loadShedding: { maxEventLoopDelayMs: 500 },
    });
    const baseUrl = `http://127.0.0.1:${activeServer.port}`;

    // 500 real requests exercising async settle + DeadlineScheduler + ctx.signal + loadShedder
    for (let batch = 0; batch < 10; batch++) {
      const jobs: Promise<Response>[] = [];
      for (let i = 0; i < 50; i++) {
        jobs.push(fetch(i % 2 === 0 ? `${baseUrl}/signal/${i}` : `${baseUrl}/ok`));
      }
      const resps = await Promise.all(jobs);
      for (const r of resps) {
        expect(r.status).toBe(200);
        await r.arrayBuffer();
      }
    }

    await activeServer.close();
    activeServer = undefined;

    // Also test stand-alone createNodeContext signal references in an isolated helper frame
    const createStandalone = (): void => {
      for (let i = 0; i < 20; i++) {
        const req = { method: 'GET', url: '/ok', headers: {}, socket: {}, on: () => req } as never;
        const res = {
          headersSent: false,
          writableFinished: true,
          on: () => res,
          writeHead: () => res,
          end: () => res,
          hasHeader: () => false,
        } as never;
        const ctx = createNodeContext(req, res);
        contextRefs.push(new WeakRef(ctx));
        signalRefs.push(new WeakRef(ctx.signal));
        ctx.json({ i });
        ctx.flushResponse();
      }
    };
    createStandalone();

    // Multiple GC passes across microtask/macrotask turns
    for (let cycle = 0; cycle < 6; cycle++) {
      await new Promise((r) => setTimeout(r, 15));
      runGc();
    }

    const aliveContexts = contextRefs.filter((r) => r.deref() !== undefined).length;
    const aliveSignals = signalRefs.filter((r) => r.deref() !== undefined).length;

    expect(aliveContexts).toBe(0);
    expect(aliveSignals).toBe(0);

    const afterTimeouts = countResource(process.getActiveResourcesInfo(), 'Timeout');
    expect(afterTimeouts).toBeLessThanOrEqual(baseTimeouts);
  }, 20_000);
});
