import type { Context } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { appendVary, buildMethodList, headerContains } from '../headers';

function createVaryContext(): { ctx: Context; set: ReturnType<typeof vi.fn> } {
  const set = vi.fn();
  const ctx = { set } as unknown as Context;
  return { ctx, set };
}

describe('appendVary', () => {
  it('does nothing once the tracked set already contains a wildcard', () => {
    const { ctx, set } = createVaryContext();

    appendVary(ctx, '*');
    set.mockClear();
    appendVary(ctx, 'Origin');

    expect(set).not.toHaveBeenCalled();
  });

  it('skips a case-insensitive duplicate without re-setting the header', () => {
    const { ctx, set } = createVaryContext();

    appendVary(ctx, 'Origin');
    set.mockClear();
    appendVary(ctx, 'origin');

    expect(set).not.toHaveBeenCalled();
  });

  it('appends onto an existing multi-value Vary header without duplicating case-insensitively', () => {
    const set = vi.fn();
    const ctx = {
      set,
      raw: { res: { getHeader: () => '  Accept-Encoding ,  Origin  ' } },
    } as unknown as Context;

    appendVary(ctx, 'origin');
    expect(set).not.toHaveBeenCalled();

    appendVary(ctx, 'Accept-Language');
    expect(set).toHaveBeenCalledWith('Vary', 'Accept-Encoding, Origin, Accept-Language');

    set.mockClear();
    appendVary(ctx, 'accept-language');
    expect(set).not.toHaveBeenCalled();
  });

  it('treats an existing comma-separated wildcard Vary header as dominant', () => {
    const set = vi.fn();
    const ctx = {
      set,
      raw: { res: { getHeader: () => 'Accept-Encoding, *' } },
    } as unknown as Context;

    appendVary(ctx, 'Origin');
    expect(set).not.toHaveBeenCalled();
  });

  it('stops appending once a wildcard is appended after an initial token', () => {
    const { ctx, set } = createVaryContext();

    appendVary(ctx, 'Origin');
    appendVary(ctx, '*');
    set.mockClear();
    appendVary(ctx, 'Accept-Encoding');

    expect(set).not.toHaveBeenCalled();
  });

  it('appends cleanly after comma-only existing Vary header', () => {
    const set = vi.fn();
    const ctx = {
      set,
      raw: { res: { getHeader: () => ' , , ' } },
    } as unknown as Context;

    appendVary(ctx, 'Origin');
    expect(set).toHaveBeenCalledWith('Vary', 'Origin');
  });
});

describe('buildMethodList', () => {
  it('uppercases a comma-separated string as-is', () => {
    expect(buildMethodList('get,post,put')).toBe('GET,POST,PUT');
  });

  it('uppercases and joins an array of methods', () => {
    expect(buildMethodList(['get', 'post'])).toBe('GET,POST');
  });
});

describe('headerContains', () => {
  it('returns false for an undefined header value', () => {
    expect(headerContains(undefined, 'post')).toBe(false);
  });

  it('finds an item case-insensitively among comma-separated values', () => {
    expect(headerContains('GET, POST, PUT', 'post')).toBe(true);
  });

  it('returns false when the item is not present', () => {
    expect(headerContains('Origin', 'Referer')).toBe(false);
  });
});
