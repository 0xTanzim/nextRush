import type { Extension, TeardownContext } from '@nextrush/types';
import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../application';
import { createRestartableApp } from '../restartable';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorCode(err: unknown): string | undefined {
  return err !== null && typeof err === 'object' && 'code' in err
    ? String((err as { code?: unknown }).code)
    : undefined;
}

describe('extension teardown dependency graph', () => {
  it('waits for an async dependent destroy to finish before starting its dependency', async () => {
    const trace: string[] = [];
    const app = createApp();

    app.extend({
      name: 'database',
      setup: () => undefined,
      destroy: async () => {
        trace.push('database:start');
        await delay(5);
        trace.push('database:end');
      },
    });
    app.extend({
      name: 'queue',
      needs: ['database'],
      setup: () => undefined,
      destroy: async () => {
        trace.push('queue:start');
        await delay(30);
        trace.push('queue:end');
      },
    });

    await app.ready();
    const errors = await app.close();

    expect(errors).toEqual([]);
    expect(trace.indexOf('queue:end')).toBeGreaterThanOrEqual(0);
    expect(trace.indexOf('database:start')).toBeGreaterThan(trace.indexOf('queue:end'));
  });

  it('waits for every branch of a diamond dependency while running siblings concurrently', async () => {
    const trace: string[] = [];
    let authStarted = false;
    let billingStarted = false;
    let siblingsOverlapped = false;
    const app = createApp();

    app.extend({
      name: 'db',
      setup: () => undefined,
      destroy: async () => {
        trace.push('db:start');
      },
    });
    app.extend({
      name: 'auth',
      needs: ['db'],
      setup: () => undefined,
      destroy: async () => {
        authStarted = true;
        if (billingStarted) siblingsOverlapped = true;
        trace.push('auth:start');
        await delay(35);
        trace.push('auth:end');
      },
    });
    app.extend({
      name: 'billing',
      needs: ['db'],
      setup: () => undefined,
      destroy: async () => {
        billingStarted = true;
        if (authStarted) siblingsOverlapped = true;
        trace.push('billing:start');
        await delay(10);
        trace.push('billing:end');
      },
    });
    app.extend({
      name: 'api',
      needs: ['auth', 'billing'],
      setup: () => undefined,
      destroy: async () => {
        trace.push('api:start');
        await delay(15);
        trace.push('api:end');
      },
    });

    await app.ready();
    const errors = await app.close();

    expect(errors).toEqual([]);
    expect(siblingsOverlapped).toBe(true);
    expect(trace.indexOf('api:end')).toBeLessThan(trace.indexOf('auth:start'));
    expect(trace.indexOf('api:end')).toBeLessThan(trace.indexOf('billing:start'));
    expect(trace.indexOf('auth:end')).toBeLessThan(trace.indexOf('db:start'));
    expect(trace.indexOf('billing:end')).toBeLessThan(trace.indexOf('db:start'));
  });

  it('preserves transitive dependency order across an extension without destroy', async () => {
    const trace: string[] = [];
    const app = createApp();

    app.extend({
      name: 'db',
      setup: () => undefined,
      destroy: async () => {
        trace.push('db:start');
      },
    });
    app.extend({
      name: 'bus',
      needs: ['db'],
      setup: () => undefined,
    });
    app.extend({
      name: 'worker',
      needs: ['bus'],
      setup: () => undefined,
      destroy: async () => {
        trace.push('worker:start');
        await delay(30);
        trace.push('worker:end');
      },
    });

    await app.ready();
    const errors = await app.close();

    expect(errors).toEqual([]);
    expect(trace.indexOf('worker:end')).toBeLessThan(trace.indexOf('db:start'));
  });

  it('deduplicates repeated needs entries and ignores post-registration needs mutations', async () => {
    const trace: string[] = [];
    const app = createApp();

    app.extend({
      name: 'db',
      setup: () => undefined,
      destroy: async () => {
        trace.push('db:start');
      },
    });

    const mutableNeeds = ['db', 'db'];
    const worker: Extension = {
      name: 'worker',
      needs: mutableNeeds,
      setup: () => undefined,
      destroy: async () => {
        trace.push('worker:start');
        await delay(25);
        trace.push('worker:end');
      },
    };
    app.extend(worker);
    mutableNeeds.length = 0;

    await app.ready();
    const errors = await app.close();

    expect(errors).toEqual([]);
    expect(trace.filter((e) => e === 'db:start')).toHaveLength(1);
    expect(trace.indexOf('worker:end')).toBeLessThan(trace.indexOf('db:start'));
  });

  it('preserves combined reverse-registration order for top-level onClose barriers', async () => {
    const order: string[] = [];
    const app = createApp();

    app.extend({ name: 'ext-1', setup: () => undefined, destroy: () => void order.push('ext-1') });
    app.onClose(() => void order.push('hook-1'));
    app.extend({ name: 'ext-2', setup: () => undefined, destroy: () => void order.push('ext-2') });
    app.onClose(() => void order.push('hook-2'));

    await app.ready();
    const errors = await app.close();

    expect(errors).toEqual([]);
    expect(order).toEqual(['hook-2', 'ext-2', 'hook-1', 'ext-1']);
  });

  it('fails explicitly with NR_CORE_TEARDOWN_CYCLE on cyclic dependencies before ready', async () => {
    const warnSpy = vi.fn();
    const app = createApp({
      logger: { info: vi.fn(), warn: warnSpy, error: vi.fn(), debug: vi.fn() },
    });

    app.extend({
      name: 'alpha',
      needs: ['beta'],
      setup: () => undefined,
      destroy: () => undefined,
    });
    app.extend({
      name: 'beta',
      needs: ['alpha'],
      setup: () => undefined,
      destroy: () => undefined,
    });

    const errors = await app.close({ timeout: 200 });

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('ready()'));
    expect(errors).toHaveLength(1);
    expect(errorCode(errors[0])).toBe('NR_CORE_TEARDOWN_CYCLE');
    expect(errors[0]!.name).toBe('TeardownCycleError');
  });

  it('does not let a hung chain block an unrelated healthy dependency chain', async () => {
    const trace: string[] = [];
    let dbDestroyed = false;
    const app = createApp();

    app.extend({
      name: 'db',
      setup: () => undefined,
      destroy: () => {
        dbDestroyed = true;
        trace.push('db:start');
      },
    });
    app.extend({
      name: 'worker',
      needs: ['db'],
      setup: () => undefined,
      destroy: () => new Promise<void>(() => undefined),
    });
    app.extend({
      name: 'redis',
      setup: () => undefined,
      destroy: async () => {
        trace.push('redis:start');
        await delay(5);
        trace.push('redis:end');
      },
    });
    app.extend({
      name: 'cache',
      needs: ['redis'],
      setup: () => undefined,
      destroy: async () => {
        trace.push('cache:start');
        await delay(5);
        trace.push('cache:end');
      },
    });

    await app.ready();
    const start = performance.now();
    const errors = await app.close({ timeout: 60 });
    const elapsed = performance.now() - start;

    expect(elapsed).toBeLessThan(350);
    expect(dbDestroyed).toBe(false);
    expect(trace.indexOf('cache:end')).toBeGreaterThanOrEqual(0);
    expect(trace.indexOf('redis:start')).toBeGreaterThan(trace.indexOf('cache:end'));

    const timeoutErr = errors.find((e) => e.name === 'TeardownTimeoutError');
    const blockedErr = errors.find((e) => e.name === 'TeardownBlockedError') as
      | (Error & { code?: string; blockedBy?: readonly string[]; reason?: string; remainingMs?: number })
      | undefined;

    expect(timeoutErr).toBeDefined();
    expect(errorCode(timeoutErr)).toBe('NR_CORE_TEARDOWN_TIMEOUT');
    expect(blockedErr).toBeDefined();
    expect(blockedErr?.code).toBe('NR_CORE_TEARDOWN_BLOCKED');
    expect(blockedErr?.blockedBy).toEqual(['worker']);
    expect(blockedErr?.reason).toBe('dependency-timeout');
    expect(blockedErr?.remainingMs).toBe(0);
  });

  it('enforces a single shared monotonic deadline across chained dependent teardowns', async () => {
    let sawAbort = false;
    let dbStarted = false;
    const app = createApp();

    app.extend({
      name: 'db',
      setup: () => undefined,
      destroy: async () => {
        dbStarted = true;
        await delay(40);
      },
    });
    app.extend({
      name: 'repo',
      needs: ['db'],
      setup: () => undefined,
      destroy: async (ctx: TeardownContext) => {
        if (ctx.signal.aborted) sawAbort = true;
        await delay(40);
      },
    });
    app.extend({
      name: 'worker',
      needs: ['repo'],
      setup: () => undefined,
      destroy: async (ctx: TeardownContext) => {
        ctx.signal.addEventListener('abort', () => {
          sawAbort = true;
        });
        await delay(40);
      },
    });

    await app.ready();
    const start = performance.now();
    const errors = await app.close({ timeout: 60 });
    const elapsed = performance.now() - start;

    expect(elapsed).toBeLessThan(115);
    expect(sawAbort).toBe(true);
    expect(dbStarted).toBe(false);
    expect(errors.some((e) => errorCode(e) === 'NR_CORE_TEARDOWN_TIMEOUT')).toBe(true);
    expect(errors.some((e) => errorCode(e) === 'NR_CORE_TEARDOWN_BLOCKED')).toBe(true);
  });

  it('passes an unbounded non-aborted TeardownContext when timeout is omitted', async () => {
    let captured: { aborted: boolean; deadlineMs: number; remaining: number } | undefined;
    const app = createApp();

    app.extend({
      name: 'unbounded',
      setup: () => undefined,
      destroy: (ctx: TeardownContext) => {
        captured = {
          aborted: ctx.signal.aborted,
          deadlineMs: ctx.deadlineMs,
          remaining: ctx.remainingMs(),
        };
      },
    });

    await app.ready();
    const errors = await app.close();

    expect(errors).toEqual([]);
    expect(captured).toEqual({
      aborted: false,
      deadlineMs: Infinity,
      remaining: Infinity,
    });
  });

  it('treats explicit timeout: Infinity as unbounded without timing out at 0ms', async () => {
    let captured: { aborted: boolean; deadlineMs: number; remaining: number } | undefined;
    let finished = false;
    const app = createApp();

    app.extend({
      name: 'explicit-infinity',
      setup: () => undefined,
      destroy: async (ctx: TeardownContext) => {
        captured = {
          aborted: ctx.signal.aborted,
          deadlineMs: ctx.deadlineMs,
          remaining: ctx.remainingMs(),
        };
        await delay(15);
        finished = true;
      },
    });

    await app.ready();
    const errors = await app.close({ timeout: Infinity });

    expect(errors).toEqual([]);
    expect(finished).toBe(true);
    expect(captured).toEqual({
      aborted: false,
      deadlineMs: Infinity,
      remaining: Infinity,
    });
  });

  it('aborts the shared TeardownContext signal and decrements remainingMs at deadline expiry', async () => {
    let beforeAbort = Infinity;
    let atAbort = Infinity;
    const app = createApp();

    app.extend({
      name: 'coop',
      setup: () => undefined,
      destroy: async (ctx: TeardownContext) => {
        beforeAbort = ctx.remainingMs();
        await new Promise<void>((resolve) => {
          ctx.signal.addEventListener('abort', () => {
            atAbort = ctx.remainingMs();
            resolve();
          });
        });
      },
    });

    await app.ready();
    const start = performance.now();
    await app.close({ timeout: 50 });
    const elapsed = performance.now() - start;

    expect(beforeAbort).toBeGreaterThan(0);
    expect(beforeAbort).toBeLessThanOrEqual(50);
    expect(atAbort).toBe(0);
    expect(elapsed).toBeLessThan(300);
  });

  it('releases dependencies on settled rejection by default (release-dependents)', async () => {
    const dbDestroy = vi.fn();
    const app = createApp();

    app.extend({ name: 'db', setup: () => undefined, destroy: dbDestroy });
    app.extend({
      name: 'worker',
      needs: ['db'],
      setup: () => undefined,
      destroy: async () => {
        throw new Error('worker boom');
      },
    });

    await app.ready();
    const errors = await app.close();

    expect(dbDestroy).toHaveBeenCalledTimes(1);
    expect(errors.map((e) => e.message)).toContain('worker boom');
    expect(errors.some((e) => e.name === 'TeardownBlockedError')).toBe(false);
  });

  it('blocks dependencies on settled rejection under block-dependents while running unrelated extensions', async () => {
    const dbDestroy = vi.fn();
    const cacheDestroy = vi.fn();
    const app = createApp();

    app.extend({ name: 'db', setup: () => undefined, destroy: dbDestroy });
    app.extend({
      name: 'worker',
      needs: ['db'],
      setup: () => undefined,
      destroy: async () => {
        throw new Error('worker boom');
      },
    });
    app.extend({ name: 'cache', setup: () => undefined, destroy: cacheDestroy });

    await app.ready();
    const errors = await app.close({ onUnitRejection: 'block-dependents' });

    expect(dbDestroy).not.toHaveBeenCalled();
    expect(cacheDestroy).toHaveBeenCalledTimes(1);
    expect(errors.some((e) => e.message === 'worker boom')).toBe(true);
    const blocked = errors.find((e) => e.name === 'TeardownBlockedError') as
      | (Error & { code?: string; blockedBy?: readonly string[]; reason?: string })
      | undefined;
    expect(blocked?.code).toBe('NR_CORE_TEARDOWN_BLOCKED');
    expect(blocked?.blockedBy).toEqual(['worker']);
    expect(blocked?.reason).toBe('dependency-rejected');
  });

  it('binds onClose registered inside extension setup so dependents finish before it runs', async () => {
    const trace: string[] = [];
    const app = createApp();

    app.extend({
      name: 'db',
      setup: ({ app: host }) => {
        (host as unknown as { onClose: (fn: () => void) => void }).onClose(() => {
          trace.push('db:onClose');
        });
      },
      destroy: async () => {
        trace.push('db:destroy');
      },
    });
    app.extend({
      name: 'worker',
      needs: ['db'],
      setup: () => undefined,
      destroy: async () => {
        trace.push('worker:start');
        await delay(15);
        trace.push('worker:destroy');
      },
    });

    await app.ready();
    const errors = await app.close();

    expect(errors).toEqual([]);
    const workerIdx = trace.indexOf('worker:destroy');
    expect(workerIdx).toBeGreaterThanOrEqual(0);
    expect(trace.indexOf('db:onClose')).toBeGreaterThan(workerIdx);
    expect(trace.indexOf('db:destroy')).toBeGreaterThan(workerIdx);
  });

  it('passes an unbounded TeardownContext and cleans up owned onClose hooks on failed boot rollback', async () => {
    const ownedHookCalls: string[] = [];
    let rollbackCtx: { aborted: boolean; remaining: number } | undefined;
    let bootAttempt = 0;
    let shouldFail = true;
    const app = createApp();

    app.extend({
      name: 'db',
      setup: ({ app: host }) => {
        const attempt = ++bootAttempt;
        (host as unknown as { onClose: (fn: () => void) => void }).onClose(() => {
          ownedHookCalls.push(`boot-${String(attempt)}:close-pool`);
        });
      },
      destroy: (ctx: TeardownContext) => {
        rollbackCtx = {
          aborted: ctx.signal.aborted,
          remaining: ctx.remainingMs(),
        };
      },
    });
    app.extend({
      name: 'failing',
      setup: () => {
        if (shouldFail) {
          shouldFail = false;
          throw new Error('boot failed');
        }
      },
    });

    await expect(app.ready()).rejects.toThrow('boot failed');
    expect(rollbackCtx).toEqual({ aborted: false, remaining: Infinity });
    expect(ownedHookCalls).toEqual(['boot-1:close-pool']);

    await app.ready();
    await app.close();
    expect(ownedHookCalls).toEqual(['boot-1:close-pool', 'boot-2:close-pool']);
  });

  it('resets telemetry shutdown registration across close so reboot re-wires shutdown', async () => {
    const shutdown1 = vi.fn().mockResolvedValue(undefined);
    const shutdown2 = vi.fn().mockResolvedValue(undefined);
    const app = createRestartableApp();

    const attach = app as unknown as {
      _attachTelemetry(a: { observer: Record<string, unknown>; shutdown: () => Promise<void> }): void;
    };

    attach._attachTelemetry({ observer: {}, shutdown: shutdown1 });
    await app.ready();
    await app.close();
    expect(shutdown1).toHaveBeenCalledTimes(1);

    attach._attachTelemetry({ observer: {}, shutdown: shutdown2 });
    await app.ready();
    await app.close();
    expect(shutdown2).toHaveBeenCalledTimes(1);
  });

  it('satisfies all transitive dependency edges on arbitrary random DAGs', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 14 }).chain((nodeCount) =>
          fc.record({
            nodeCount: fc.constant(nodeCount),
            edges: fc.array(
              fc.tuple(fc.integer({ min: 1, max: nodeCount - 1 }), fc.integer({ min: 0, max: nodeCount - 2 })),
              { maxLength: nodeCount * 3 }
            ),
            hasDestroy: fc.array(fc.boolean(), { minLength: nodeCount, maxLength: nodeCount }),
            delays: fc.array(fc.integer({ min: 0, max: 3 }), { minLength: nodeCount, maxLength: nodeCount }),
            barrierPositions: fc.array(fc.integer({ min: 0, max: nodeCount }), { maxLength: 3 }),
          })
        ),
        async ({ nodeCount, edges, hasDestroy, delays, barrierPositions }) => {
          const adj = Array.from({ length: nodeCount }, () => new Set<number>());
          for (const [dep, target] of edges) {
            if (target < dep) adj[dep]!.add(target);
          }

          const app = createApp();
          const startOrder = new Map<number, number>();
          const endOrder = new Map<number, number>();
          let tick = 0;
          const barriersAt = new Set(barrierPositions);

          for (let i = 0; i < nodeCount; i++) {
            const needs = [...adj[i]!].map((d) => `ext-${String(d)}`);
            const dupNeeds = needs.length > 0 ? [...needs, needs[0]!] : needs;
            const dMs = delays[i]!;
            const ext: Extension = {
              name: `ext-${String(i)}`,
              ...(dupNeeds.length > 0 ? { needs: dupNeeds } : {}),
              setup: () => undefined,
              ...(hasDestroy[i]
                ? {
                    destroy: async () => {
                      startOrder.set(i, ++tick);
                      if (dMs > 0) await delay(dMs);
                      endOrder.set(i, ++tick);
                    },
                  }
                : {}),
            };
            app.extend(ext);
            if (barriersAt.has(i)) {
              app.onClose(() => undefined);
            }
          }

          await app.ready();
          const errors = await app.close();
          expect(errors).toEqual([]);

          const reachable = (from: number, to: number): boolean => {
            const stack = [...adj[from]!];
            const seen = new Set<number>();
            while (stack.length > 0) {
              const cur = stack.pop()!;
              if (cur === to) return true;
              if (seen.has(cur)) continue;
              seen.add(cur);
              for (const next of adj[cur]!) stack.push(next);
            }
            return false;
          };

          for (let i = 0; i < nodeCount; i++) {
            if (!hasDestroy[i]) continue;
            expect(startOrder.has(i)).toBe(true);
            expect(endOrder.has(i)).toBe(true);
            for (let j = 0; j < nodeCount; j++) {
              if (!hasDestroy[j] || i === j) continue;
              if (reachable(i, j)) {
                expect(endOrder.get(i)!).toBeLessThan(startOrder.get(j)!);
              }
            }
          }
        }
      ),
      { numRuns: 35, seed: 42 }
    );
  });

  it('rolls back setup-owned onClose hooks when setup throws and does not leak them across retries', async () => {
    const calls: string[] = [];
    const app = createApp();
    let attempts = 0;

    app.extend({
      name: 'flaky',
      setup: ({ app: host }) => {
        attempts++;
        const attempt = attempts;
        (host as unknown as { onClose: (fn: () => void) => void }).onClose(() => {
          calls.push(`close-hook-${attempt}`);
        });
        if (attempt === 1) {
          throw new Error('setup failed after registering onClose');
        }
      },
      destroy: () => {
        calls.push('destroy');
      },
    });

    await expect(app.ready()).rejects.toThrow('setup failed after registering onClose');
    expect(calls).toEqual(['close-hook-1']);

    await app.ready();
    await app.close();
    expect(calls).toEqual(['close-hook-1', 'destroy', 'close-hook-2']);
  });

  it('preserves and runs setup-owned onClose hooks when close() races with pending setup()', async () => {
    const events: string[] = [];
    let releaseSetup!: () => void;
    const setupGate = new Promise<void>((resolve) => {
      releaseSetup = resolve;
    });
    const app = createApp();

    app.extend({
      name: 'slow',
      setup: async ({ app: host }) => {
        events.push('setup-start');
        (host as unknown as { onClose: (fn: () => void) => void }).onClose(() => {
          events.push('slow-onClose');
        });
        await setupGate;
        events.push('setup-end');
      },
      destroy: () => {
        events.push('slow-destroy');
      },
    });

    const readyPromise = app.ready().catch((err: unknown) => err);
    await delay(5);
    const closePromise = app.close();
    await delay(5);
    releaseSetup();

    const readyResult = await readyPromise;
    await closePromise;

    expect(errorCode(readyResult)).toBe('APP_CLOSED_DURING_BOOT');
    expect(events).toContain('slow-onClose');
    expect(events).toContain('slow-destroy');
  });

  it('prevents a stale closed-epoch ready() rejection from clobbering a new boot epoch', async () => {
    let failOldSetup!: (err: Error) => void;
    const oldGate = new Promise<void>((_resolve, reject) => {
      failOldSetup = reject;
    });
    let releaseNewSetup!: () => void;
    const newGate = new Promise<void>((resolve) => {
      releaseNewSetup = resolve;
    });
    let bootCount = 0;
    const app = createRestartableApp();

    app.extend({
      name: 'epoch-ext',
      setup: async () => {
        bootCount++;
        if (bootCount === 1) {
          await oldGate;
        } else {
          await newGate;
        }
      },
    });

    const r1 = app.ready().catch((err: unknown) => err);
    await delay(5);
    await app.close();

    app.extend({
      name: 'epoch-ext',
      setup: async () => {
        await newGate;
      },
    });
    const r2 = app.ready();
    await delay(5);
    const target = app as unknown as {
      _bootInProgress: boolean;
      _activeBootExtensionName: string | null;
      _readyPromise: Promise<unknown> | null;
    };
    expect(target._bootInProgress).toBe(true);
    expect(target._activeBootExtensionName).toBe('epoch-ext');
    expect(target._readyPromise).not.toBeNull();

    failOldSetup(new Error('stale epoch boom'));
    await r1;

    expect(target._bootInProgress).toBe(true);
    expect(target._activeBootExtensionName).toBe('epoch-ext');
    expect(target._readyPromise).not.toBeNull();

    releaseNewSetup();
    await r2;
    await app.close();
  });

  it('rolls back re-entrantly registered extensions without orphaning them on setup failure', async () => {
    const events: string[] = [];
    let failSecond = true;
    const app = createApp();

    app.extend({
      name: 'ext-a',
      setup: ({ app: host }) => {
        events.push('setup-a');
        (host as unknown as { extend: (ext: Extension<unknown>) => void }).extend({
          name: 'ext-b',
          setup: () => {
            events.push('setup-b');
            if (failSecond) {
              throw new Error('ext-b boom');
            }
          },
          destroy: () => {
            events.push('destroy-b');
          },
        });
      },
      destroy: () => {
        events.push('destroy-a');
      },
    });

    await expect(app.ready()).rejects.toThrow('ext-b boom');
    failSecond = false;
    await app.ready();
    await app.close();

    expect(events).toEqual(['setup-a', 'setup-b', 'destroy-a', 'setup-a', 'setup-b', 'destroy-b', 'destroy-a']);
  });
});
