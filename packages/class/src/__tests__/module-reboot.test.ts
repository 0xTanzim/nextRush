import { appFetch } from './_test-fetch';
import { createRestartableApp } from '@nextrush/core/restartable';
import { createRouter } from '@nextrush/router';
import { describe, expect, it } from 'vitest';
import { Controller, Get } from '../decorators.js';
import { registerControllers } from '../module-bootstrap.js';

@Controller('/items')
class ItemsController {
  @Get('/')
  list() {
    return { items: ['a', 'b'] };
  }
}

describe('class module reboot cleanup', () => {
  it('clears mounted route tracking on app.close() so re-registering after reboot succeeds', async () => {
    const router = createRouter();
    const app = createRestartableApp({ router });

    registerControllers(app, [ItemsController]);
    await app.ready();
    const first = await appFetch(app, new Request('http://localhost/items'));
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ items: ['a', 'b'] });

    await app.close();
    router.reset();

    expect(() => registerControllers(app, [ItemsController])).not.toThrow();
    await app.ready();
    const second = await appFetch(app, new Request('http://localhost/items'));
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ items: ['a', 'b'] });
    await app.close();
  });
});
