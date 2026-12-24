import { createApp } from '@nextrush/core';
import { OBSERVE_HANDLE_KEY } from '@nextrush/types/symbols';
import { afterEach, describe, expect, it } from 'vitest';

import { getDefaultObserveHandle, observe, type ObserveHandle } from '../observe-handle';

const g = globalThis as Record<symbol, unknown>;

describe('observe() LIFO shutdown and per-app capabilities isolation', () => {
  const handles: ObserveHandle[] = [];

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()!.shutdown();
    }
    Reflect.deleteProperty(g, OBSERVE_HANDLE_KEY);
  });

  it('does not mutate globalThis and keeps module default handle LIFO when A shuts down before B', async () => {
    const a = observe({ service: 'svc-a', endpoints: false, sample: 1 });
    handles.push(a);
    const b = observe({ service: 'svc-b', endpoints: false, sample: 1 });
    handles.push(b);

    expect(g[OBSERVE_HANDLE_KEY]).toBeUndefined();
    expect(getDefaultObserveHandle()).toBe(b);

    await a.shutdown();
    expect(g[OBSERVE_HANDLE_KEY]).toBeUndefined();
    expect(getDefaultObserveHandle()).toBe(b);

    await b.shutdown();
    expect(g[OBSERVE_HANDLE_KEY]).toBeUndefined();
    expect(getDefaultObserveHandle()).toBeUndefined();
  });

  it('restores the most recent still-live module default handle when a middle handle closes first', async () => {
    const a = observe({ service: 'svc-a', endpoints: false, sample: 1 });
    handles.push(a);
    const b = observe({ service: 'svc-b', endpoints: false, sample: 1 });
    handles.push(b);
    const c = observe({ service: 'svc-c', endpoints: false, sample: 1 });
    handles.push(c);

    await b.shutdown();
    expect(g[OBSERVE_HANDLE_KEY]).toBeUndefined();
    expect(getDefaultObserveHandle()).toBe(c);

    await c.shutdown();
    expect(g[OBSERVE_HANDLE_KEY]).toBeUndefined();
    expect(getDefaultObserveHandle()).toBe(a);

    await a.shutdown();
    expect(g[OBSERVE_HANDLE_KEY]).toBeUndefined();
    expect(getDefaultObserveHandle()).toBeUndefined();
  });

  it('never overwrites an unrelated pre-existing globalThis property at OBSERVE_HANDLE_KEY', async () => {
    const external = { external: true };
    g[OBSERVE_HANDLE_KEY] = external;

    const a = observe({ service: 'svc-a', endpoints: false, sample: 1 });
    handles.push(a);
    const b = observe({ service: 'svc-b', endpoints: false, sample: 1 });
    handles.push(b);

    expect(g[OBSERVE_HANDLE_KEY]).toBe(external);

    await a.shutdown();
    expect(g[OBSERVE_HANDLE_KEY]).toBe(external);

    await b.shutdown();
    expect(g[OBSERVE_HANDLE_KEY]).toBe(external);
  });

  it('keeps double shutdown idempotent without disturbing remaining live handles', async () => {
    const a = observe({ service: 'svc-a', endpoints: false, sample: 1 });
    handles.push(a);
    const b = observe({ service: 'svc-b', endpoints: false, sample: 1 });
    handles.push(b);

    await a.shutdown();
    await a.shutdown();
    expect(g[OBSERVE_HANDLE_KEY]).toBeUndefined();
    expect(getDefaultObserveHandle()).toBe(b);

    await b.shutdown();
    expect(g[OBSERVE_HANDLE_KEY]).toBeUndefined();
    expect(getDefaultObserveHandle()).toBeUndefined();
  });

  it('isolates observe handles per app.capabilities and cleans them on handle.shutdown() and app.close()', async () => {
    const handleA = observe({ service: 'app-a', endpoints: false, sample: 1 });
    handles.push(handleA);
    const handleB = observe({ service: 'app-b', endpoints: false, sample: 1 });
    handles.push(handleB);

    const appA = createApp({ telemetry: handleA });
    const appB = createApp();
    appB.use(handleB.middleware());

    expect(g[OBSERVE_HANDLE_KEY]).toBeUndefined();
    expect(appA.capabilities.get(OBSERVE_HANDLE_KEY)).toBe(handleA);
    expect(appB.capabilities.get(OBSERVE_HANDLE_KEY)).toBe(handleB);

    await handleA.shutdown();
    expect(appA.capabilities.get(OBSERVE_HANDLE_KEY)).toBeUndefined();
    expect(appB.capabilities.get(OBSERVE_HANDLE_KEY)).toBe(handleB);

    await appB.close();
    expect(appB.capabilities.get(OBSERVE_HANDLE_KEY)).toBeUndefined();
  });

  it('removes stale OBSERVE_HANDLE_KEY when observer is replaced or app closes without shutdown hook', async () => {
    const handle = observe({ service: 'replace-test', endpoints: false, sample: 1 });
    handles.push(handle);
    const app = createApp();
    app.setTelemetryObserver(handle.observer);
    expect(app.capabilities.get(OBSERVE_HANDLE_KEY)).toBe(handle);

    const bareObserver = {
      onRequestStart: () => ({}),
      onRequestEnd: () => undefined,
    };
    app.setTelemetryObserver(bareObserver);
    expect(app.capabilities.get(OBSERVE_HANDLE_KEY)).toBeUndefined();

    app.setTelemetryObserver(handle.observer);
    expect(app.capabilities.get(OBSERVE_HANDLE_KEY)).toBe(handle);
    await app.close();
    expect(app.capabilities.get(OBSERVE_HANDLE_KEY)).toBeUndefined();
  });
});
