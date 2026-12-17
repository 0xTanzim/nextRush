import { describe, expect, it } from 'vitest';
import { CONTAINER, Service, type Container } from '@nextrush/di';
import { createApp } from '../../../core/src/index.js';
import { createRouter } from '../../../router/src/index.js';
import { Controller, Get, Module, registerModule } from '../index.js';

describe('@nextrush/class — nested app.fetch resolution isolation', () => {
  it('allows a transient controller constructor to start an independent nested app.fetch when CONTAINER is enabled elsewhere', async () => {
    let app!: ReturnType<typeof createApp>;
    let nestedStarted = false;
    let nestedResponse: Promise<Response> | undefined;

    @Service()
    class UnrelatedContainerConsumer {
      static readonly inject = [CONTAINER] as const;
      constructor(readonly ctr: Container) {}
    }

    @Service({ scope: 'transient' })
    @Controller('/nested-fetch')
    class NestedFetchController {
      static readonly inject = [CONTAINER] as const;
      constructor(readonly ctr: Container) {
        if (!nestedStarted) {
          nestedStarted = true;
          nestedResponse = app.fetch(new Request('http://localhost/nested-fetch/inner'));
        }
      }

      @Get('/outer')
      async outer() {
        const res = await nestedResponse!;
        return { status: res.status, body: await res.json() };
      }

      @Get('/inner')
      inner() {
        return { ok: true };
      }
    }

    @Module({ controllers: [NestedFetchController], providers: [UnrelatedContainerConsumer] })
    class AppModule {}

    app = createApp({ router: createRouter() });
    await registerModule(app, AppModule);
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/nested-fetch/outer'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 200, body: { ok: true } });
    await app.close();
  });
});
