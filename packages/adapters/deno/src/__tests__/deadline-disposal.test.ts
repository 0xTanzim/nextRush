import { createApp } from '@nextrush/core';
import { DeadlineScheduler } from '@nextrush/runtime/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHandler } from '../adapter';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Deno adapter createHandler DeadlineScheduler disposal', () => {
  it('disposes its owned DeadlineScheduler when app.close() runs', async () => {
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

    const handler = createHandler(app, { timeout: 5_000 });
    const pending = handler(new Request('http://localhost/slow'));
    await new Promise((r) => setTimeout(r, 20));

    expect(created.length).toBe(1);
    expect(created[0]!.activeCount).toBe(1);

    await app.close();
    expect(created[0]!.activeCount).toBe(0);

    releaseHandler?.();
    await pending;
  });
});
