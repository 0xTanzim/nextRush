import { afterEach, describe, expect, it, vi } from 'vitest';

describe('CSRF blinding key retry behavior', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('clears a transient key import rejection so constant-time comparison can recover', async () => {
    const failure = new Error('temporary blinding key import failure');
    const originalImportKey = crypto.subtle.importKey.bind(crypto.subtle);
    const importKey = vi
      .spyOn(crypto.subtle, 'importKey')
      .mockRejectedValueOnce(failure)
      .mockImplementation(originalImportKey);
    const { constantTimeEqual } = await import('../token.js');

    await expect(constantTimeEqual('same', 'same')).rejects.toBe(failure);
    expect(importKey).toHaveBeenCalledOnce();
    importKey.mockRestore();

    await expect(constantTimeEqual('same', 'same')).resolves.toBe(true);
  });

  it('handles persistent key import failures and retries without retaining stale pending state', async () => {
    const failure = new Error('persistent blinding key import failure');
    const importKey = vi.spyOn(crypto.subtle, 'importKey').mockRejectedValue(failure);
    const { constantTimeEqual } = await import('../token.js');

    const results = await Promise.allSettled([
      constantTimeEqual('left', 'right'),
      constantTimeEqual('left', 'right'),
    ]);
    expect(results).toHaveLength(2);
    expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected']);
    for (const result of results) {
      if (result.status === 'rejected') expect(result.reason).toBe(failure);
    }
    expect(importKey).toHaveBeenCalledOnce();

    await expect(constantTimeEqual('left', 'right')).rejects.toBe(failure);
    expect(importKey).toHaveBeenCalledTimes(2);
  });
});
