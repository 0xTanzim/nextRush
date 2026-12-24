import { OBSERVE_HANDLE_KEY } from '@nextrush/types/symbols';
import { afterEach, describe, expect, it } from 'vitest';

import { getDefaultObserveHandle, observe, type ObserveHandle } from '../observe-handle';

const g = globalThis as Record<symbol, unknown>;

describe('observe() LIFO / out-of-order shutdown handle restoration', () => {
  const handles: ObserveHandle[] = [];

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()!.shutdown();
    }
    Reflect.deleteProperty(g, OBSERVE_HANDLE_KEY);
  });

  it('does not restore global handle to closed handle A when A shuts down before B', async () => {
    const a = observe({ service: 'svc-a', endpoints: false, sample: 1 });
    handles.push(a);
    const b = observe({ service: 'svc-b', endpoints: false, sample: 1 });
    handles.push(b);

    expect(g[OBSERVE_HANDLE_KEY]).toBe(b);
    expect(getDefaultObserveHandle()).toBe(b);

    await a.shutdown();
    expect(g[OBSERVE_HANDLE_KEY]).toBe(b);
    expect(getDefaultObserveHandle()).toBe(b);

    await b.shutdown();
    expect(g[OBSERVE_HANDLE_KEY]).toBeUndefined();
    expect(getDefaultObserveHandle()).toBeUndefined();
  });

  it('restores the most recent still-live handle when a middle handle closes first', async () => {
    const a = observe({ service: 'svc-a', endpoints: false, sample: 1 });
    handles.push(a);
    const b = observe({ service: 'svc-b', endpoints: false, sample: 1 });
    handles.push(b);
    const c = observe({ service: 'svc-c', endpoints: false, sample: 1 });
    handles.push(c);

    await b.shutdown();
    expect(g[OBSERVE_HANDLE_KEY]).toBe(c);
    expect(getDefaultObserveHandle()).toBe(c);

    await c.shutdown();
    expect(g[OBSERVE_HANDLE_KEY]).toBe(a);
    expect(getDefaultObserveHandle()).toBe(a);

    await a.shutdown();
    expect(g[OBSERVE_HANDLE_KEY]).toBeUndefined();
    expect(getDefaultObserveHandle()).toBeUndefined();
  });

  it('restores a pre-existing external global handle only after all live handles shut down', async () => {
    const external = { external: true };
    g[OBSERVE_HANDLE_KEY] = external;

    const a = observe({ service: 'svc-a', endpoints: false, sample: 1 });
    handles.push(a);
    const b = observe({ service: 'svc-b', endpoints: false, sample: 1 });
    handles.push(b);

    await a.shutdown();
    expect(g[OBSERVE_HANDLE_KEY]).toBe(b);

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
    expect(g[OBSERVE_HANDLE_KEY]).toBe(b);
    expect(getDefaultObserveHandle()).toBe(b);

    await b.shutdown();
    expect(g[OBSERVE_HANDLE_KEY]).toBeUndefined();
    expect(getDefaultObserveHandle()).toBeUndefined();
  });
});
