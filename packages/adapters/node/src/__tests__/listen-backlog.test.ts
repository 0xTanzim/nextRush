import { createApp } from '@nextrush/core';
import { Server } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serve, type ServerInstance } from '../adapter';

let instance: ServerInstance | undefined;

afterEach(async () => {
  if (instance) {
    await instance.close();
    instance = undefined;
  }
  vi.restoreAllMocks();
});

describe('serve() — TCP accept-queue backlog', () => {
  it('passes an explicit backlog greater than Node’s 511 default to server.listen()', async () => {
    const listenSpy = vi.spyOn(Server.prototype, 'listen');

    const app = createApp();
    instance = await serve(app, { port: 0 });

    expect(listenSpy).toHaveBeenCalledTimes(1);
    const args = listenSpy.mock.calls[0] as unknown[] | undefined;
    expect(args).toBeDefined();
    const backlogArg = args?.[2];
    expect(typeof backlogArg).toBe('number');
    expect(backlogArg).toBeGreaterThan(511);
  });
});
