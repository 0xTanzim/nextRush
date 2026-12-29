import { createApp } from '@nextrush/core';
import { DeadlineScheduler } from '@nextrush/runtime/core';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCloudflareHandler, createFetchHandler } from '../adapter';
import type { EdgeContext, EdgeExecutionContext } from '../context';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Edge adapter DeadlineScheduler disposal and positional dispatch', () => {
  it('disposes the internal DeadlineScheduler when app.close() runs for createFetchHandler', async () => {
    const app = createApp();
    let releaseHandler: (() => void) | undefined;
    app.use(async (ctx) => {
      await new Promise<void>((resolve) => {
        releaseHandler = resolve;
      });
      ctx.json({ ok: true });
    });

    const created: DeadlineScheduler[] = [];
    const origRegister = DeadlineScheduler.prototype.tryRegisterArg;
    vi.spyOn(DeadlineScheduler.prototype, 'tryRegisterArg').mockImplementation(function (
      this: DeadlineScheduler,
      delayMs,
      onDeadline,
      arg
    ) {
      if (!created.includes(this)) created.push(this);
      return origRegister.call(this, delayMs, onDeadline, arg);
    });

    const handler = createFetchHandler(app, { timeout: 5_000 });
    const pending = handler(new Request('http://localhost/slow'));
    await new Promise((r) => setTimeout(r, 20));

    expect(created.length).toBe(1);
    expect(created[0]!.activeCount).toBe(1);

    await app.close();
    expect(created[0]!.activeCount).toBe(0);

    releaseHandler?.();
    await pending;
  });

  it('disposes the internal DeadlineScheduler when app.close() runs for createCloudflareHandler', async () => {
    const app = createApp();
    let releaseHandler: (() => void) | undefined;
    app.use(async (ctx) => {
      await new Promise<void>((resolve) => {
        releaseHandler = resolve;
      });
      ctx.json({ ok: true });
    });

    const created: DeadlineScheduler[] = [];
    const origRegister = DeadlineScheduler.prototype.tryRegisterArg;
    vi.spyOn(DeadlineScheduler.prototype, 'tryRegisterArg').mockImplementation(function (
      this: DeadlineScheduler,
      delayMs,
      onDeadline,
      arg
    ) {
      if (!created.includes(this)) created.push(this);
      return origRegister.call(this, delayMs, onDeadline, arg);
    });

    const cf = createCloudflareHandler(app, { timeout: 5_000 });
    const pending = cf.fetch(
      new Request('http://localhost/cf-slow'),
      {},
      { waitUntil: () => undefined }
    );
    await new Promise((r) => setTimeout(r, 20));

    expect(created.length).toBe(1);
    expect(created[0]!.activeCount).toBe(1);

    await app.close();
    expect(created[0]!.activeCount).toBe(0);

    releaseHandler?.();
    await pending;
  });

  it('passes (request, env, ctx) positionally in createCloudflareHandler without allocating wrapper objects', async () => {
    const app = createApp();
    const waited: Promise<unknown>[] = [];
    const execCtx: EdgeExecutionContext = {
      waitUntil: (p) => {
        waited.push(p);
      },
    };
    app.use((ctx) => {
      const edge = ctx as unknown as EdgeContext<{ NAME: string }>;
      edge.waitUntil(Promise.resolve(edge.env?.NAME));
      ctx.json({ name: edge.env?.NAME ?? null });
    });

    const cf = createCloudflareHandler<{ NAME: string }>(app);
    const res = await cf.fetch(
      new Request('http://localhost/cf'),
      { NAME: 'edge-zero-alloc' },
      execCtx
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: 'edge-zero-alloc' });
    expect(await Promise.all(waited)).toEqual(['edge-zero-alloc']);

    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'adapter.ts'), 'utf8');
    expect(src).not.toContain('{ executionContext: ctx, env }');
    expect(src).not.toContain('interface EdgeExtras');
  });

  it('binds env strictly to arg2 and executionContext strictly to arg3 in createCloudflareHandler even when env has a waitUntil method', async () => {
    const app = createApp();
    let seenSecret: string | undefined;
    let seenExecCtx: unknown = 'UNSET';
    const envWaitUntil = vi.fn();
    const flush = vi.fn();
    Object.defineProperty(app, 'telemetryObserver', {
      value: { flush },
      configurable: true,
    });

    app.use((ctx) => {
      const edge = ctx as unknown as EdgeContext<{ secret: string; waitUntil: () => void }>;
      seenSecret = edge.env?.secret;
      seenExecCtx = edge.executionContext;
      ctx.json({ secret: edge.env?.secret ?? null, hasExecCtx: edge.executionContext !== undefined });
    });

    const cf = createCloudflareHandler<{ secret: string; waitUntil: () => void }>(app);
    const res = await cf.fetch(
      new Request('http://localhost/cf-env-waituntil'),
      { secret: 's3cr3t', waitUntil: envWaitUntil },
      undefined as unknown as EdgeExecutionContext
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ secret: 's3cr3t', hasExecCtx: false });
    expect(seenSecret).toBe('s3cr3t');
    expect(seenExecCtx).toBeUndefined();
    expect(envWaitUntil).not.toHaveBeenCalled();
    expect(flush).not.toHaveBeenCalled();
  });
});
