import { createApp, type Logger } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import type { buildNativeRouteTable } from '@nextrush/runtime/web';
import { describe, expect, it, vi } from 'vitest';
import { buildBunNativeRoutes } from '../adapter';

type NativeRouteTable = ReturnType<typeof buildNativeRouteTable>;

function getNativeRoute(
  table: NativeRouteTable,
  pattern: string,
  method: string
): ((req: Request, srv?: unknown) => Response | Promise<Response>) | undefined {
  const entry = table?.[pattern];
  if (entry === undefined || typeof entry === 'function') return undefined;
  return entry[method];
}

function makeLogger(): { logger: Logger; error: ReturnType<typeof vi.fn> } {
  const error = vi.fn();
  const logger: Logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error,
  };
  return { logger, error };
}

describe('Bun native routes onFormatterError parity', () => {
  it('routes rejected compiled.handleError through onFormatterError on both sync-throwing and async-rejecting routes', async () => {
    const syncOriginal = new Error('sync-route-boom');
    const asyncOriginal = new Error('async-route-boom');
    const formatterErr = new Error('formatter-rejected');

    const router = createRouter();
    router.get('/sync-boom', () => {
      throw syncOriginal;
    });
    router.get('/async-boom', async () => {
      await Promise.resolve();
      throw asyncOriginal;
    });

    const app = createApp({ router });
    await app.ready();

    const compiled = app.compile();
    const brokenCompiled = {
      ...compiled,
      handleError: vi.fn(async () => {
        throw formatterErr;
      }),
    };

    const { logger, error } = makeLogger();
    const table = buildBunNativeRoutes(app, brokenCompiled, { timeout: 100 }, logger);

    const syncRes = await getNativeRoute(table, '/sync-boom', 'GET')!(new Request('http://localhost/sync-boom'));
    expect(syncRes.status).toBe(500);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenLastCalledWith(
      'Request error formatter failed:',
      formatterErr,
      'Original error:',
      syncOriginal
    );

    error.mockClear();
    const asyncRes = await getNativeRoute(table, '/async-boom', 'GET')!(new Request('http://localhost/async-boom'));
    expect(asyncRes.status).toBe(500);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenLastCalledWith(
      'Request error formatter failed:',
      formatterErr,
      'Original error:',
      asyncOriginal
    );
  });
});
