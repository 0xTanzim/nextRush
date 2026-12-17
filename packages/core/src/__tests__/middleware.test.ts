import type { Middleware } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { compose, flattenMiddleware, isMiddleware } from '@nextrush/shared/executor';
import { createMockContext } from './_shared/create-mock-context';

describe('compose', () => {
  describe('error handling', () => {
    it('should throw if middleware is not an array', () => {
      expect(() => compose('not an array' as unknown as Middleware[])).toThrow(TypeError);
      expect(() => compose('not an array' as unknown as Middleware[])).toThrow(
        'Middleware stack must be an array'
      );
    });

    it('should throw if middleware contains non-function', () => {
      expect(() => compose(['string'] as unknown as Middleware[])).toThrow(TypeError);
      expect(() => compose(['string'] as unknown as Middleware[])).toThrow(
        'Middleware must be a function'
      );
    });
  });
});

describe('isMiddleware', () => {
  it('should return true for functions', () => {
    expect(isMiddleware(() => {})).toBe(true);
    expect(isMiddleware(async () => {})).toBe(true);
  });

  it('should return false for non-functions', () => {
    expect(isMiddleware('string')).toBe(false);
    expect(isMiddleware(123)).toBe(false);
    expect(isMiddleware(null)).toBe(false);
    expect(isMiddleware(undefined)).toBe(false);
    expect(isMiddleware({})).toBe(false);
  });
});

describe('flattenMiddleware', () => {
  it('should flatten nested middleware arrays', () => {
    const mw1: Middleware = vi.fn();
    const mw2: Middleware = vi.fn();
    const mw3: Middleware = vi.fn();

    const result = flattenMiddleware([mw1, [mw2, mw3]]);

    expect(result).toHaveLength(3);
    expect(result[0]).toBe(mw1);
    expect(result[1]).toBe(mw2);
    expect(result[2]).toBe(mw3);
  });

  it('should handle deeply nested arrays', () => {
    const mw: Middleware = vi.fn();

    const result = flattenMiddleware([[mw]]);

    expect(result).toHaveLength(1);
    expect(result[0]).toBe(mw);
  });

  it('should return empty array for empty input', () => {
    expect(flattenMiddleware([])).toEqual([]);
  });
});

describe('compose: double-response warning', () => {
  it('should warn when middleware sends response AND calls next()', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const ctx = createMockContext();
    const middleware: Middleware[] = [
      async (c, next) => {
        (c as { responded: boolean }).responded = true;
        await next();
      },
      async () => {
      },
    ];

    const composed = compose(middleware, { warnDoubleResponse: true });
    await composed(ctx);

    expect(warnSpy).toHaveBeenCalledOnce();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('called next() after the response was already committed')
    );

    warnSpy.mockRestore();
  });

  it('should NOT warn when middleware sends response without calling next()', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const ctx = createMockContext();
    const middleware: Middleware[] = [
      async (c) => {
        (c as { responded: boolean }).responded = true;
      },
    ];

    const composed = compose(middleware, { warnDoubleResponse: true });
    await composed(ctx);

    expect(warnSpy).not.toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  it('should NOT warn when warning is disabled', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const ctx = createMockContext();
    const middleware: Middleware[] = [
      async (c, next) => {
        (c as { responded: boolean }).responded = true;
        await next();
      },
    ];

    const composed = compose(middleware, { warnDoubleResponse: false });
    await composed(ctx);

    expect(warnSpy).not.toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  it('should NOT warn by default when options are omitted', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const ctx = createMockContext();
    const middleware: Middleware[] = [
      async (c, next) => {
        (c as { responded: boolean }).responded = true;
        await next();
      },
      async () => {},
    ];

    const composed = compose(middleware);
    await composed(ctx);

    expect(warnSpy).not.toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  it('should NOT warn when middleware calls next() without sending response', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const ctx = createMockContext();
    const middleware: Middleware[] = [
      async (_c, next) => {
        await next();
      },
    ];

    const composed = compose(middleware, { warnDoubleResponse: true });
    await composed(ctx);

    expect(warnSpy).not.toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  it('should NOT warn when downstream sends response after pass-through middleware', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const ctx = createMockContext();
    const middleware: Middleware[] = [
      async (_c, next) => {
        await next();
      },
      async (_c, next) => {
        await next();
      },
      async (c) => {
        (c as { responded: boolean }).responded = true;
      },
    ];

    const composed = compose(middleware, { warnDoubleResponse: true });
    await composed(ctx);

    expect(warnSpy).not.toHaveBeenCalled();

    warnSpy.mockRestore();
  });
});
