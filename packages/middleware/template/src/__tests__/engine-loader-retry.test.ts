import { describe, expect, it, vi } from 'vitest';
import { createEngineLoader } from '../adapters/engine.js';

describe('createEngineLoader retry and coalescing', () => {
  it('shares one cold install promise across concurrent callers', async () => {
    let resolveInstall: ((value: { engine: string }) => void) | undefined;
    const install = vi.fn(
      () =>
        new Promise<{ engine: string }>((resolve) => {
          resolveInstall = resolve;
        })
    );
    const load = createEngineLoader<{ engine: string }>('TestEngine', install);

    const first = load();
    const second = load();

    expect(second).toBe(first);
    expect(install).toHaveBeenCalledOnce();
    resolveInstall?.({ engine: 'ready' });

    await expect(first).resolves.toEqual({ engine: 'ready' });
    await expect(load()).resolves.toEqual({ engine: 'ready' });
  });

  it('clears a transient install rejection so a later call can recover', async () => {
    const install = vi
      .fn<() => Promise<{ engine: string }>>()
      .mockRejectedValueOnce(new Error('temporary install failure'))
      .mockResolvedValue({ engine: 'ready' });
    const load = createEngineLoader<{ engine: string }>('TestEngine', install);

    await expect(load()).rejects.toMatchObject({ code: 'TEMPLATE_ADAPTER_NOT_INSTALLED' });
    await expect(load()).resolves.toEqual({ engine: 'ready' });
    expect(install).toHaveBeenCalledTimes(2);
  });

  it('keeps persistent install failures deterministic and retryable', async () => {
    const install = vi.fn<() => Promise<never>>().mockRejectedValue(new Error('missing engine'));
    const load = createEngineLoader<never>('TestEngine', install);

    const [first, second] = await Promise.allSettled([load(), load()]);
    expect(first.status).toBe('rejected');
    expect(second.status).toBe('rejected');
    if (first.status !== 'rejected' || second.status !== 'rejected') return;
    expect(first.reason).toMatchObject({
      code: 'TEMPLATE_ADAPTER_NOT_INSTALLED',
      message: 'TestEngine is not installed. Please install it with: npm install testengine',
    });
    expect(second.reason).toBe(first.reason);
    expect(install).toHaveBeenCalledOnce();

    await expect(load()).rejects.toMatchObject({ code: 'TEMPLATE_ADAPTER_NOT_INSTALLED' });
    expect(install).toHaveBeenCalledTimes(2);
  });
});
