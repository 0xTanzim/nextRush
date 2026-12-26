import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.restoreAllMocks();
});

async function freshWarn(): Promise<(field: string, owner?: object) => void> {
  vi.resetModules();
  return (await import('../outgoing-warnings')).warnDiscardedWriteOnce as (
    field: string,
    owner?: object
  ) => void;
}

describe('warnDiscardedWriteOnce', () => {
  it('warns once per distinct owner object so independent apps both report their first discarded write', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const warnDiscardedWriteOnce = await freshWarn();

    const appA = { name: 'app-a' };
    const appB = { name: 'app-b' };

    warnDiscardedWriteOnce('X-A-1', appA);
    warnDiscardedWriteOnce('X-A-2', appA);
    warnDiscardedWriteOnce('X-B-1', appB);
    warnDiscardedWriteOnce('X-B-2', appB);

    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[0]?.[0])).toContain('X-A-1');
    expect(String(warn.mock.calls[1]?.[0])).toContain('X-B-1');
  });

  it('falls back to a single warning when no owner is provided', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const warnDiscardedWriteOnce = await freshWarn();

    warnDiscardedWriteOnce('X-Default-1');
    warnDiscardedWriteOnce('X-Default-2');

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('X-Default-1');
  });

  it('accepts function owners such as logger callbacks', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const warnDiscardedWriteOnce = await freshWarn();

    const loggerA = () => undefined;
    const loggerB = () => undefined;

    warnDiscardedWriteOnce('body', loggerA);
    warnDiscardedWriteOnce('X-Ignored', loggerA);
    warnDiscardedWriteOnce('body', loggerB);

    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('falls back safely without throwing if a non-object owner is passed at runtime', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const warnDiscardedWriteOnce = await freshWarn();

    expect(() => warnDiscardedWriteOnce('X-Null', null as unknown as object)).not.toThrow();
    expect(() => warnDiscardedWriteOnce('X-Null-2', null as unknown as object)).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
