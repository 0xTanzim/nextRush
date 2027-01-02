import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import { Controller, Get, Module, registerModule } from '../index.js';

describe('hierarchical @Module({ prefix }) inheritance', () => {
  it('composes registerModule prefix + nested @Module prefixes + @Controller prefix + route path', async () => {
    @Controller('/finance')
    class FinanceController {
      @Get('/summary')
      summary() {
        return { domain: 'operations', feature: 'finance' };
      }
    }

    @Module({
      controllers: [FinanceController],
    })
    class FinanceModule {}

    @Module({
      prefix: '/operations',
      imports: [FinanceModule],
    })
    class OperationsDomainModule {}

    @Module({
      prefix: '/v1',
      imports: [OperationsDomainModule],
    })
    class AppModule {}

    const app = createApp({ router: createRouter() });
    const reg = registerModule(app, AppModule, { prefix: '/api' });

    expect(reg.graph.routes.map((r) => r.path)).toEqual(['/api/v1/operations/finance/summary']);

    const res = await toFetchHandler(app)(
      new Request('http://localhost/api/v1/operations/finance/summary'),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ domain: 'operations', feature: 'finance' });
  });
});
