import { describe, expect, it } from 'vitest';
import { createApp } from '../index.js';
import { serve } from '../serve.js';
import { Controller, Get, Module, Service, registerModule, type OnInit, type OnShutdown } from '../class.js';

describe('P1.3 — Graceful HTTP Shutdown & Boot Barrier Bridge (serve() <-> compiled.shutdown())', () => {
  it('runs OnInit before serving, drains in-flight slow HTTP request before OnShutdown, and propagates shutdown timeout', async () => {
    const events: string[] = [];

    @Service()
    class DbPool implements OnInit, OnShutdown {
      connected = false;
      async onInit() {
        await new Promise((r) => setTimeout(r, 15));
        this.connected = true;
        events.push('db:init');
      }
      async onShutdown() {
        this.connected = false;
        events.push('db:shutdown');
      }
    }

    let markStarted!: () => void;
    const reqStarted = new Promise<void>((r) => {
      markStarted = r;
    });

    @Controller('/work')
    class WorkController {
      static readonly inject = [DbPool] as const;
      readonly db: DbPool;
      constructor(db: DbPool) {
        this.db = db;
      }

      @Get('/slow')
      async slow() {
        events.push(`req:start:connected=${String(this.db.connected)}`);
        markStarted();
        await new Promise((r) => setTimeout(r, 100));
        events.push(`req:end:connected=${String(this.db.connected)}`);
        return { ok: true, connected: this.db.connected };
      }
    }

    @Module({
      providers: [DbPool],
      controllers: [WorkController],
    })
    class AppModule {}

    const app = createApp();
    registerModule(app as unknown as Parameters<typeof registerModule>[0], AppModule);

    const server = await serve(app, { port: 0, host: '127.0.0.1', shutdownTimeout: 2000 });
    expect(events).toEqual(['db:init']);

    const reqPromise = fetch(`http://127.0.0.1:${String(server.port)}/work/slow`);
    await reqStarted;
    const closePromise = server.close();

    const res = await reqPromise;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, connected: true });

    await closePromise;
    expect(events).toEqual([
      'db:init',
      'req:start:connected=true',
      'req:end:connected=true',
      'db:shutdown',
    ]);
  });

  it('propagates app.close({ timeout }) into compiled.shutdown() when a service hangs during teardown', async () => {
    @Service()
    class HangingPool implements OnShutdown {
      async onShutdown() {
        await new Promise((r) => setTimeout(r, 5000));
      }
    }

    @Controller('/hang')
    class HangController {
      static readonly inject = [HangingPool] as const;
      readonly pool: HangingPool;
      constructor(pool: HangingPool) {
        this.pool = pool;
      }
      @Get('/')
      ping() {
        return { ok: true };
      }
    }

    @Module({ providers: [HangingPool], controllers: [HangController] })
    class HangModule {}

    const app = createApp();
    registerModule(app as unknown as Parameters<typeof registerModule>[0], HangModule);
    await app.ready();

    const t0 = performance.now();
    const errors = await app.close({ timeout: 60 });
    const elapsed = performance.now() - t0;

    expect(elapsed).toBeLessThan(500);
    expect(errors.length).toBeGreaterThanOrEqual(1);
    expect(errors.some((e) => e.name === 'TeardownTimeoutError')).toBe(true);
  });

  it('forwards remaining monotonic budget from TeardownContext into compiled.shutdown()', async () => {
    const app = createApp();
    let capturedDestroy:
      | ((ctx: { readonly signal: AbortSignal; readonly deadlineMs: number; remainingMs(): number }) => void | Promise<void>)
      | undefined;

    const origExtend = app.extend.bind(app);
    app.extend = ((ext: Parameters<typeof app.extend>[0]) => {
      if (ext.destroy) capturedDestroy = ext.destroy;
      return origExtend(ext);
    }) as typeof app.extend;

    @Service()
    class SlowPool implements OnShutdown {
      async onShutdown() {
        await new Promise((r) => setTimeout(r, 800));
      }
    }

    @Controller('/budget')
    class BudgetController {
      static readonly inject = [SlowPool] as const;
      readonly pool: SlowPool;
      constructor(pool: SlowPool) {
        this.pool = pool;
      }
      @Get('/')
      ping() {
        return { ok: true };
      }
    }

    @Module({ providers: [SlowPool], controllers: [BudgetController] })
    class BudgetModule {}

    registerModule(app as unknown as Parameters<typeof registerModule>[0], BudgetModule);
    await app.ready();

    expect(capturedDestroy).toBeDefined();
    const ac = new AbortController();
    const t0 = performance.now();
    await expect(
      capturedDestroy!({
        signal: ac.signal,
        deadlineMs: t0 + 55,
        remainingMs: () => 55,
      })
    ).rejects.toMatchObject({
      name: 'TeardownTimeoutError',
      code: 'DI_TEARDOWN_TIMEOUT',
    });
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(350);
  });
});
