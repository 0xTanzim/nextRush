import * as fc from 'fast-check';
import { NextRushError } from '@nextrush/errors';
import { INSPECT_PROVIDER } from '@nextrush/stage-meta';
import type { Extension } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { createRestartableApp } from '../restartable';
import { appRequest } from './_shared/test-fetch';

function traced(name: string, trace: string[], overrides: Partial<Extension> = {}): Extension {
  return {
    name,
    setup: () => {
      trace.push(`setup:${name}`);
    },
    onServe: () => {
      trace.push(`serve:${name}`);
    },
    destroy: () => {
      trace.push(`destroy:${name}`);
    },
    ...overrides,
  };
}

function gate(): { readonly opened: Promise<void>; readonly open: () => void } {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

describe('extension onServe lifecycle', () => {
  it('does not run onServe during ready(), start(), compile(), or fetch dispatch', async () => {
    const trace: string[] = [];
    const app = createApp();
    app.use((ctx) => {
      ctx.json({ ok: true });
    });
    app.extend(traced('jobs', trace));

    await app.ready();
    app.start();
    app.compile();
    const res = await appRequest(app, '/');

    expect(res.status).toBe(200);
    expect(trace).toEqual(['setup:jobs']);
    await app.close();
    expect(trace).toEqual(['setup:jobs', 'destroy:jobs']);
  });

  it('runs onServe once per epoch in registration order, awaiting each hook', async () => {
    const trace: string[] = [];
    const app = createApp();
    app.extend(
      traced('a', trace, {
        onServe: async () => {
          trace.push('serve:a:start');
          await Promise.resolve();
          trace.push('serve:a:end');
        },
      })
    );
    app.extend({ name: 'plain', setup: () => undefined });
    app.extend(traced('b', trace));
    await app.ready();

    await app.notifyServed();
    await app.notifyServed();

    expect(trace).toEqual(['setup:a', 'setup:b', 'serve:a:start', 'serve:a:end', 'serve:b']);
  });

  it('calls onServe with the extension as receiver', async () => {
    class Jobs implements Extension {
      readonly name = 'jobs';
      served = 0;
      setup(): void {}
      onServe(): void {
        this.served++;
      }
    }
    const jobs = new Jobs();
    const app = createApp();
    app.extend(jobs);
    await app.ready();
    await app.notifyServed();
    expect(jobs.served).toBe(1);
  });

  it('makes concurrent and reentrant callers wait for the single in-flight run', async () => {
    const trace: string[] = [];
    const hold = gate();
    const app = createApp();
    let reentrant: Promise<void> | undefined;
    app.extend(
      traced('a', trace, {
        onServe: async () => {
          trace.push('serve:a');
          reentrant ??= app.notifyServed();
          await hold.opened;
          trace.push('serve:a:done');
        },
      })
    );
    await app.ready();

    const first = app.notifyServed();
    const second = app.notifyServed().then(() => {
      trace.push('second:settled');
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(trace).toEqual(['setup:a', 'serve:a']);

    hold.open();
    await Promise.all([first, second, reentrant]);
    expect(trace).toEqual(['setup:a', 'serve:a', 'serve:a:done', 'second:settled']);
  });

  it('rejects before ready() without consuming the epoch', async () => {
    const trace: string[] = [];
    const app = createApp();
    app.extend(traced('jobs', trace));

    await expect(app.notifyServed()).rejects.toMatchObject({ code: 'APP_NOT_READY' });
    expect(trace).toEqual([]);

    await app.ready();
    await app.notifyServed();
    expect(trace).toEqual(['setup:jobs', 'serve:jobs']);
  });

  it('skips onServe while draining and after close', async () => {
    const trace: string[] = [];
    const hold = gate();
    const app = createApp();
    app.extend(traced('jobs', trace, { destroy: () => hold.opened }));
    await app.ready();

    const closing = app.close();
    expect(app.isDraining).toBe(true);
    await app.notifyServed();
    hold.open();
    await closing;
    expect(app.isClosed).toBe(true);
    await app.notifyServed();

    expect(trace).toEqual(['setup:jobs']);
  });

  it('stops running remaining hooks when the app closes mid-run', async () => {
    const trace: string[] = [];
    const hold = gate();
    const app = createApp();
    app.extend(traced('a', trace, { onServe: () => hold.opened }));
    app.extend(traced('b', trace));
    await app.ready();
    const drain = gate();
    app.onClose(() => drain.opened);

    const serving = app.notifyServed();
    await Promise.resolve();
    const closing = app.close();
    hold.open();
    await serving;
    expect(trace).toEqual(['setup:a', 'setup:b']);
    drain.open();
    await closing;

    expect(trace).not.toContain('serve:b');
    expect(trace.filter((e) => e.startsWith('destroy:')).sort()).toEqual(['destroy:a', 'destroy:b']);
  });

  it.each(['throw', 'reject'] as const)(
    'propagates an onServe %s, skips later hooks, and does not rerun in the same epoch',
    async (mode) => {
      const trace: string[] = [];
      const failure = new NextRushError('scheduler failed', { code: 'TEST_FAILURE' });
      const app = createApp();
      app.extend(
        traced('a', trace, {
          onServe: () => {
            trace.push('serve:a');
            if (mode === 'throw') throw failure;
            return Promise.reject(failure);
          },
        })
      );
      app.extend(traced('b', trace));
      await app.ready();

      await expect(app.notifyServed()).rejects.toBe(failure);
      await expect(app.notifyServed()).rejects.toBe(failure);
      expect(trace).toEqual(['setup:a', 'setup:b', 'serve:a']);
    }
  );

  it('runs onServe again in each new epoch of a restartable app', async () => {
    const trace: string[] = [];
    const app = createRestartableApp();
    const jobs = traced('jobs', trace);

    for (let cycle = 0; cycle < 2; cycle++) {
      app.extend(jobs);
      await app.ready();
      await app.notifyServed();
      await app.notifyServed();
      await app.close();
    }

    expect(trace).toEqual([
      'setup:jobs',
      'serve:jobs',
      'destroy:jobs',
      'setup:jobs',
      'serve:jobs',
      'destroy:jobs',
    ]);
  });

  it('recovers in the next epoch after a failed run', async () => {
    let attempts = 0;
    const app = createRestartableApp();
    const jobs: Extension = {
      name: 'jobs',
      setup: () => undefined,
      onServe: () => {
        attempts++;
        if (attempts === 1) throw new NextRushError('first run failed', { code: 'TEST_FAILURE' });
      },
    };
    await app.extend(jobs).ready();
    await expect(app.notifyServed()).rejects.toMatchObject({ code: 'TEST_FAILURE' });
    await app.close();

    await app.extend(jobs).ready();
    await app.notifyServed();
    expect(attempts).toBe(2);
  });

  it('keeps a stale run from an earlier epoch out of the rebooted epoch', async () => {
    const trace: string[] = [];
    const hold = gate();
    let runs = 0;
    const app = createRestartableApp();
    const a = traced('a', trace, {
      onServe: () => {
        runs++;
        trace.push(`serve:a:${String(runs)}`);
        return runs === 1 ? hold.opened : undefined;
      },
    });
    const b = traced('b', trace);

    await app.extend(a).extend(b).ready();
    const stale = app.notifyServed();
    await Promise.resolve();
    await app.close();
    await app.extend(a).extend(b).ready();
    hold.open();
    await stale;
    expect(trace).not.toContain('serve:b');

    await app.notifyServed();
    expect(trace.filter((e) => e.startsWith('serve:'))).toEqual(['serve:a:1', 'serve:a:2', 'serve:b']);
  });

  it('runs each hook exactly once per served epoch for arbitrary extensions and call counts', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.record({ hook: fc.boolean(), deferred: fc.boolean() }), { maxLength: 5 }),
        fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 1, maxLength: 3 }),
        async (specs, cycles) => {
          const app = createRestartableApp();
          const trace: string[] = [];
          const extensions = specs.map((spec, i): Extension => {
            const name = `ext${String(i)}`;
            return {
              name,
              setup: () => undefined,
              ...(spec.hook
                ? {
                    onServe: () => {
                      if (!spec.deferred) {
                        trace.push(name);
                        return undefined;
                      }
                      return Promise.resolve().then(() => {
                        trace.push(name);
                      });
                    },
                  }
                : {}),
            };
          });
          const perEpoch = specs.flatMap((spec, i) => (spec.hook ? [`ext${String(i)}`] : []));
          const expected: string[] = [];
          for (const calls of cycles) {
            for (const extension of extensions) app.extend(extension);
            await app.ready();
            await Promise.all(Array.from({ length: calls }, () => app.notifyServed()));
            if (calls > 0) expected.push(...perEpoch);
            await app.close();
          }
          expect(trace).toEqual(expected);
        }
      ),
      { seed: 20261231, numRuns: 40 }
    );
  });
});

describe('extension inspection', () => {
  it('exposes registered extensions before ready() without booting the app', () => {
    const trace: string[] = [];
    const app = createApp();
    const a = traced('a', trace);
    const b = traced('b', trace);
    app.extend(a).extend(b);
    const epoch = app.lifecycleEpoch;

    const { extensions } = app[INSPECT_PROVIDER]();

    expect(extensions).toHaveLength(2);
    expect(extensions[0]).toBe(a);
    expect(extensions[1]).toBe(b);
    expect(trace).toEqual([]);
    expect(app.isReady).toBe(false);
    expect(app.lifecycleEpoch).toBe(epoch);
  });

  it('returns a detached, immutable snapshot of the extension list', () => {
    const app = createApp();
    const a = traced('a', []);
    app.extend(a);
    const { extensions } = app[INSPECT_PROVIDER]();

    expect(Reflect.set(extensions, 0, traced('x', []))).toBe(false);
    app.extend(traced('b', []));

    expect(extensions).toHaveLength(1);
    expect(extensions[0]).toBe(a);
    expect(app[INSPECT_PROVIDER]().extensions.map((e) => e.name)).toEqual(['a', 'b']);
  });

  it('returns an empty list when no extensions are registered', () => {
    expect(createApp()[INSPECT_PROVIDER]().extensions).toEqual([]);
  });
});
