import { describe, expect, it, vi } from 'vitest';
import type { Logger } from '@nextrush/types';
import { createWebRunner } from '../web-runner';
import type { WebRunnerApp, WebRunnerContext } from '../web-runner';
import { WebResponseBuilder } from '../response-builder';

class ContractContext {
  readonly method = 'POST' as const;
  readonly path = '/';
  readonly bodyLength?: number;
  status = 200;
  timeoutTriggered = 0;
  body: unknown;
  private readonly builder = new WebResponseBuilder('POST');

  constructor(bodyLength?: number) {
    this.bodyLength = bodyLength;
  }

  get responded(): boolean {
    return this.builder.responded;
  }

  triggerTimeout(): void {
    this.timeoutTriggered += 1;
  }

  set(field: string, value: string | number | string[]): void {
    this.builder.set(field, value);
  }

  json(data: unknown): void {
    this.builder.json(data, this.status);
  }

  getResponse(): Response {
    return this.builder.getResponse(this.status);
  }
}

type Ctx = WebRunnerContext & ContractContext;

class ContractApp implements WebRunnerApp<(ctx: Ctx) => Promise<void>> {
  isReady = false;
  isProduction = true;
  logger: Logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };

  private readonly dispatch: (ctx: Ctx) => Promise<void>;

  constructor(dispatch: (ctx: Ctx) => Promise<void>) {
    this.dispatch = dispatch;
  }

  ready(): Promise<unknown> {
    this.isReady = true;
    return Promise.resolve();
  }

  callback(): (ctx: Ctx) => Promise<void> {
    return (ctx: Ctx) => this.dispatch(ctx);
  }

  start(): void {}
}

function never(): Promise<void> {
  return new Promise<void>(() => undefined);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function runWith(
  dispatch: (ctx: Ctx) => Promise<void>,
  timeout: number,
  bodyLength?: number
): { run: () => Promise<Response>; contexts: Ctx[] } {
  const contexts: Ctx[] = [];
  const run = createWebRunner<Ctx>(new ContractApp(dispatch) as never, {
    label: 'test',
    timeout,
    makeContext: () => {
      const ctx = new ContractContext(bodyLength) as unknown as Ctx;
      contexts.push(ctx);
      return ctx;
    },
  });
  return { run: () => Promise.resolve(run(new Request('http://localhost/slow', { method: 'POST' }), undefined)), contexts };
}

async function within<T>(promise: Promise<T>, ms: number, label: string): Promise<T | string> {
  return Promise.race([promise, delay(ms).then(() => label)]);
}

describe('timeout contract — committed response vs settled dispatch', () => {
  it('answers a committed response whose dispatch never settles, at the deadline', async () => {
    const { run, contexts } = runWith(async (ctx) => {
      ctx.json({ ok: true });
      await never();
    }, 5);

    const settled = await within(run(), 200, 'HUNG');

    expect(settled).not.toBe('HUNG');
    const response = settled as Response;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(contexts[0]?.timeoutTriggered).toBe(1);
  });

  it('still delivers a committed response that lands after the deadline', async () => {
    const { run, contexts } = runWith(async (ctx) => {
      await Promise.resolve();
      ctx.json({ ok: true });
      await never();
    }, 5);

    const settled = await within(run(), 200, 'HUNG');

    expect(settled).not.toBe('HUNG');
    const response = settled as Response;
    expect(response.status).toBe(200);
    expect(contexts[0]?.timeoutTriggered).toBe(1);
  });

  it('keeps a header written after commit when it arrives before the deadline', async () => {
    const { run } = runWith(async (ctx) => {
      ctx.json({ ok: true });
      ctx.set('x-late', 'before-deadline');
      await delay(2);
    }, 50);

    const response = await run();

    expect(response.status).toBe(200);
    expect(response.headers.get('x-late')).toBe('before-deadline');
  });

  it('propagates a synchronous rejection as a 500', async () => {
    const { run } = runWith(() => {
      throw new Error('sync boom');
    }, 50);

    const response = await run();

    expect(response.status).toBe(500);
  });

  it('propagates an asynchronous rejection as a 500', async () => {
    const { run } = runWith(async () => {
      await Promise.resolve();
      throw new Error('async boom');
    }, 50);

    const response = await run();

    expect(response.status).toBe(500);
  });

  it('answers 504, not 500, when the handler rejects only after the deadline', async () => {
    const { run, contexts } = runWith(async () => {
      await delay(30);
      throw new Error('late boom');
    }, 5);

    const response = await run();
    await delay(40);

    expect(response.status).toBe(504);
    expect(contexts[0]?.timeoutTriggered).toBe(1);
  });

  it('arms the deadline at once for a dispatch that carries a body', async () => {
    const { run } = runWith(
      async (ctx) => {
        ctx.json({ ok: true });
      },
      50,
      1024
    );

    const realSetTimeout = globalThis.setTimeout;
    let armed = 0;
    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
      armed += 1;
      return realSetTimeout(...args);
    }) as typeof setTimeout;

    try {
      const response = await run();
      expect(response.status).toBe(200);
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }

    expect(armed).toBe(1);
  });

  it('keeps the turn window for a declared empty body', async () => {
    const { run } = runWith(
      async (ctx) => {
        ctx.json({ ok: true });
      },
      50,
      0
    );

    const realSetTimeout = globalThis.setTimeout;
    let armed = 0;
    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
      armed += 1;
      return realSetTimeout(...args);
    }) as typeof setTimeout;

    try {
      const response = await run();
      expect(response.status).toBe(200);
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }

    expect(armed).toBe(0);
  });

  it('answers 504 for a body-bearing dispatch that never settles', async () => {
    const { run, contexts } = runWith(() => never(), 5, 1024);

    const response = await run();

    expect(response.status).toBe(504);
    expect(contexts[0]?.timeoutTriggered).toBe(1);
  });

  it('logs through app.logger and falls back to 500 when error handling rejects under deadline settler', async () => {
    const logger: Logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
    const app = new ContractApp(async () => {
      await Promise.resolve();
      throw new Error('handler boom');
    });
    app.logger = logger;
    (app as WebRunnerApp<(ctx: Ctx) => Promise<void>>).formatDispatchError = (_err, ctx) => {
      (ctx as unknown as ContractContext).json({ formatted: true });
    };

    const run = createWebRunner<Ctx>(app as never, {
      label: 'test',
      timeout: 50,
      makeContext: () => {
        const ctx = new ContractContext();
        ctx.getResponse = () => Promise.reject(new Error('response build boom')) as unknown as Response;
        return ctx as unknown as Ctx;
      },
    });

    const response = await run(new Request('http://localhost/boom', { method: 'POST' }), undefined);

    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith('Error handler threw:', expect.any(Error));
  });

  it('settles with 500 instead of hanging when response finalization or error formatting throws synchronously under deadline settler', async () => {
    const logger: Logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
    const app = new ContractApp(async () => {
      await Promise.resolve();
      throw new Error('handler boom');
    });
    app.logger = logger;
    (app as WebRunnerApp<(ctx: Ctx) => Promise<void>>).formatDispatchError = () => {
      throw new Error('sync error formatter boom');
    };

    const run = createWebRunner<Ctx>(app as never, {
      label: 'test',
      timeout: 50,
      makeContext: () => {
        const ctx = new ContractContext();
        ctx.getResponse = () => {
          throw new Error('sync getResponse boom');
        };
        return ctx as unknown as Ctx;
      },
    });

    const response = await run(new Request('http://localhost/sync-boom', { method: 'POST' }), undefined);

    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith('Error handler threw:', expect.any(Error));
  });
});
