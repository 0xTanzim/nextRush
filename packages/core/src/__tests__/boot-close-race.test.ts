import { describe, expect, it } from 'vitest';
import { createApp } from '../application';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('boot/close race: extension destroy runs exactly once per completed setup', () => {
  it('close() during a slow setup destroys the extension once, after setup completes', async () => {
    const gate = deferred();
    const calls: string[] = [];
    const app = createApp();
    app.extend({
      name: 'slow',
      setup: async () => {
        calls.push('setup:start');
        await gate.promise;
        calls.push('setup:done');
      },
      destroy: () => {
        calls.push('destroy');
      },
    });

    const boot = app.ready();
    await new Promise((r) => setImmediate(r));
    const closing = app.close();
    gate.resolve();

    await closing;
    await expect(boot).rejects.toMatchObject({ code: 'APP_CLOSED_DURING_BOOT' });
    expect(calls).toEqual(['setup:start', 'setup:done', 'destroy']);
  });

  it('close() during the second setup destroys each completed extension exactly once', async () => {
    const gate = deferred();
    const calls: string[] = [];
    const app = createApp();
    app.extend({
      name: 'a',
      setup: () => {
        calls.push('setup:a');
      },
      destroy: () => {
        calls.push('destroy:a');
      },
    });
    app.extend({
      name: 'b',
      setup: async () => {
        calls.push('setup:b:start');
        await gate.promise;
        calls.push('setup:b:done');
      },
      destroy: () => {
        calls.push('destroy:b');
      },
    });

    const boot = app.ready();
    await new Promise((r) => setImmediate(r));
    const closing = app.close();
    gate.resolve();

    await closing;
    await expect(boot).rejects.toMatchObject({ code: 'APP_CLOSED_DURING_BOOT' });
    expect(calls.filter((c) => c === 'destroy:a')).toHaveLength(1);
    expect(calls.filter((c) => c === 'destroy:b')).toHaveLength(1);
    expect(calls.indexOf('destroy:b')).toBeGreaterThan(calls.indexOf('setup:b:done'));
    expect(calls.indexOf('destroy:a')).toBeGreaterThan(calls.indexOf('setup:a'));
  });

  it('failed boot rolls back once; a following close() does not destroy the rolled-back extension again', async () => {
    const calls: string[] = [];
    const app = createApp();
    app.extend({
      name: 'a',
      setup: () => {
        calls.push('setup:a');
      },
      destroy: () => {
        calls.push('destroy:a');
      },
    });
    app.extend({
      name: 'b',
      setup: () => {
        throw new Error('b-fail');
      },
      destroy: () => {
        calls.push('destroy:b');
      },
    });

    await expect(app.ready()).rejects.toThrow('b-fail');
    expect(calls).toEqual(['setup:a', 'destroy:a']);

    await app.close();
    expect(calls.filter((c) => c === 'destroy:a')).toHaveLength(1);
  });
});
