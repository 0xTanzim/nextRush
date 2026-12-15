import { describe, expect, expectTypeOf, it } from 'vitest';
import type {
  FetchAdapter,
  FetchHandler,
  FetchHandlerOptions,
  HandlerOptions,
  ServerAdapter,
  ServerHandle,
  UniversalFetchHandler,
} from '../adapter';

describe('ServerAdapter', () => {
  it('is satisfiable by a server-style adapter generic over the app type', async () => {
    interface FakeApp {
      readonly name: string;
    }
    interface FakeOptions {
      port?: number;
    }

    const adapter = {
      async serve(_app: FakeApp, _options?: FakeOptions): Promise<ServerHandle> {
        return {
          address: () => ({ port: 8080, host: '0.0.0.0' }),
          close: () => Promise.resolve(),
        };
      },
      createHandler(_app: FakeApp, _options?: HandlerOptions): (req: unknown) => void {
        return () => undefined;
      },
    } satisfies ServerAdapter<FakeApp, FakeOptions>;

    const handle = await adapter.serve({ name: 'app' }, { port: 8080 });
    expect(handle.address().host).toBe('0.0.0.0');
    const fetchAdapter = {
      createFetchHandler(_app: FakeApp, _options?: FetchHandlerOptions): FetchHandler {
        return (_request: Request) => new Response('ok');
      },
    } satisfies FetchAdapter<FakeApp>;

    const handler = fetchAdapter.createFetchHandler({ name: 'app' });
    const res = await handler(new Request('http://localhost/'));
    expect(res.status).toBe(200);
  });
});

describe('Adapter contract negatives', () => {
  it('rejects adapters missing members or returning wrong shapes', () => {
    // prettier-ignore
    // @ts-expect-error - a ServerAdapter missing createHandler must not satisfy the contract
    const missingCreate: ServerAdapter = { serve: (_app: unknown) => Promise.resolve({ address: () => ({ port: 0, host: '' }), close: () => Promise.resolve() }) };
    expect(typeof missingCreate.serve).toBe('function');
    expectTypeOf<{ serve: (_app: unknown) => Promise<unknown> }>().not.toMatchTypeOf<ServerAdapter>();
    // prettier-ignore
    // @ts-expect-error - serve must resolve to a ServerHandle, not a bare object
    const badServe: ServerAdapter = { serve: (_app: unknown) => Promise.resolve({ nope: true }), createHandler: (_app: unknown) => () => undefined };
    expect(typeof badServe.serve).toBe('function');
    expect(typeof badServe.createHandler).toBe('function');
    // prettier-ignore
    // @ts-expect-error - createFetchHandler must return a FetchHandler producing a Response
    const badFetch: FetchAdapter = { createFetchHandler: (_app: unknown) => (_req: Request): string => 'not a response' };
    expect(typeof badFetch.createFetchHandler).toBe('function');
  });
});


describe('UniversalFetchHandler', () => {
  it('is satisfiable by a 1-argument fetch handler', async () => {
    const handler: UniversalFetchHandler = (_request: Request) => new Response('one-arg');
    const res = await handler(new Request('http://localhost/'));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('one-arg');
  });

});
