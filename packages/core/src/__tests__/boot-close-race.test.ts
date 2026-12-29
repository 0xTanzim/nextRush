import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { createRestartableApp } from '../restartable';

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

  it('ready() called while close() is in flight waits for shutdown to settle before booting', async () => {
    const destroyGate = deferred();
    const events: string[] = [];
    const app = createRestartableApp();
    app.extend({
      name: 'slow-destroy',
      setup: () => {
        events.push('setup:1');
      },
      destroy: async () => {
        events.push('destroy:1:start');
        await destroyGate.promise;
        events.push('destroy:1:done');
      },
    });

    await app.ready();
    expect(events).toEqual(['setup:1']);

    const closing = app.close();
    await new Promise((r) => setImmediate(r));
    expect(events).toEqual(['setup:1', 'destroy:1:start']);

    let rebootResolved = false;
    const reboot = app.ready().then((res) => {
      rebootResolved = true;
      events.push('reboot:done');
      return res;
    });

    await new Promise((r) => setImmediate(r));
    expect(rebootResolved).toBe(false);
    expect(events).toEqual(['setup:1', 'destroy:1:start']);

    destroyGate.resolve();
    await closing;
    await reboot;

    expect(app.isReady).toBe(true);
    expect(events.indexOf('reboot:done')).toBeGreaterThan(events.indexOf('destroy:1:done'));
  });
});
