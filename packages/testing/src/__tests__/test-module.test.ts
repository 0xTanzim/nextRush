import { describe, it, expect } from 'vitest';
import { Body, Controller, Get, Post, Query, Service, UseGuard, Validate, inject } from '@nextrush/class';
import { createToken } from '@nextrush/di';
import type { CanActivate, GuardContext, OnShutdown } from '@nextrush/class';
import { createTestModule } from '../index.js';

@Service()
class UserService {
  getUser(id: string) {
    return { id, name: 'Alice' };
  }
}

@Service({ scope: 'request' })
class RequestIdService {
  private static counter = 0;
  readonly id = ++RequestIdService.counter;
}

@Controller('/users')
class UserController {
  constructor(
    @inject(UserService) private userService: UserService,
    @inject(RequestIdService) private requestId: RequestIdService
  ) {}

  @Get('/:id')
  getUser() {
    return this.userService.getUser('123');
  }

  @Get('/info')
  getInfo() {
    return { requestId: this.requestId.id };
  }
}

@Service()
class AuthService {
  isAuthorized(): boolean {
    return true;
  }
}

class AuthGuard implements CanActivate {
  constructor(@inject(AuthService) private authService: AuthService) {}

  canActivate(_ctx: GuardContext): boolean {
    return this.authService.isAuthorized();
  }
}

@Controller('/protected')
class ProtectedController {
  @UseGuard(AuthGuard)
  @Get('/')
  getProtected() {
    return { message: 'protected' };
  }
}

describe('TestModule', () => {
  it('compiles a @UseGuard controller with AuthService', async () => {
    const ref = await createTestModule({
      providers: [AuthService, AuthGuard],
      controllers: [ProtectedController],
    }).compile();
    expect(ref.get(AuthService).isAuthorized()).toBe(true);
    await ref.close();
  });
  describe('(a) get() resolves a provider from the isolated container', () => {
    it('should resolve a service from the container', async () => {
      const testModule = createTestModule({
        providers: [UserService],
      });

      const ref = await testModule.compile();
      const service = ref.get<UserService>(UserService);

      expect(service).toBeInstanceOf(UserService);
      expect(service.getUser('1')).toEqual({ id: '1', name: 'Alice' });

      await ref.close();
    });
  });

  describe('(b) .override(Svc).useValue(fake) makes get(Svc) + controller injection return the fake', () => {
    it('overrides a multi provider with undefined as the sole resolved value', async () => {
      const token = createToken<unknown>('OVERRIDE_UNDEFINED');
      const ref = await createTestModule({
        providers: [{ provide: token, useValue: 'real', multi: true }],
      }).override(token).useValue(undefined).compile();

      expect(ref.get(token)).toBeUndefined();
      const container = (ref as unknown as { container: { resolveAll<T>(value: typeof token): T[] } }).container;
      expect(container.resolveAll(token)).toEqual([undefined]);
      await ref.close();
    });

    it('should override a service with a fake value', async () => {
      const fakeUserService = {
        getUser: (id: string) => ({ id, name: 'Bob (Fake)' }),
      };

      const testModule = createTestModule({
        providers: [UserService, RequestIdService],
        controllers: [UserController],
      })
        .override(UserService)
        .useValue(fakeUserService);

      const ref = await testModule.compile();

      const service = ref.get<typeof fakeUserService>(UserService);
      expect(service.getUser('1')).toEqual({ id: '1', name: 'Bob (Fake)' });

      const response = await ref.request('GET', '/users/123');
      expect(response.body).toEqual({ id: '123', name: 'Bob (Fake)' });

      await ref.close();
    });

    it('should override a service with a fake class', async () => {
      class FakeUserService {
        getUser(id: string) {
          return { id, name: 'Charlie (Fake)' };
        }
      }

      const testModule = createTestModule({
        providers: [UserService, RequestIdService],
        controllers: [UserController],
      })
        .override(UserService)
        .useClass(FakeUserService);

      const ref = await testModule.compile();

      const service = ref.get<FakeUserService>(UserService);
      expect(service.getUser('1')).toEqual({ id: '1', name: 'Charlie (Fake)' });

      await ref.close();
    });

    it('should override a service with a factory', async () => {
      const testModule = createTestModule({
        providers: [UserService, RequestIdService],
        controllers: [UserController],
      })
        .override(UserService)
        .useFactory(() => ({
          getUser: (id: string) => ({ id, name: 'David (Factory)' }),
        }));

      const ref = await testModule.compile();

      const service = ref.get<{ getUser: (id: string) => { id: string; name: string } }>(UserService);
      expect(service.getUser('1')).toEqual({ id: '1', name: 'David (Factory)' });

      await ref.close();
    });
  });

  describe('(c) request(GET, /path) drives a controller route and returns its JSON body + status', () => {
    it('should drive a GET request through the router and return response', async () => {
      const testModule = createTestModule({
        providers: [UserService, RequestIdService],
        controllers: [UserController],
      });

      const ref = await testModule.compile();

      const response = await ref.request('GET', '/users/123');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ id: '123', name: 'Alice' });

      await ref.close();
    });

    it('should support GET and route parameter matching', async () => {
      @Controller('/items')
      class ItemController {
        @Get('/')
        list() {
          return { items: [{ id: 1 }] };
        }

        @Get('/:id')
        getItem() {
          return { id: 1, name: 'Item 1' };
        }
      }

      const testModule = createTestModule({
        controllers: [ItemController],
      });

      const ref = await testModule.compile();

      const response = await ref.request('GET', '/items');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ items: [{ id: 1 }] });

      const byId = await ref.request('GET', '/items/7');

      expect(byId.status).toBe(200);
      expect(byId.body).toEqual({ id: 1, name: 'Item 1' });

      await ref.close();
    });
  });

  describe('(d) ISOLATION: two separate createTestModule(...).compile() do NOT share singleton instances', () => {
    it('should not share state between modules', async () => {
      @Service()
      class CounterService {
        count = 0;
        increment() {
          return ++this.count;
        }
      }

      const testModule1 = createTestModule({
        providers: [CounterService],
      });

      const testModule2 = createTestModule({
        providers: [CounterService],
      });

      const ref1 = await testModule1.compile();
      const ref2 = await testModule2.compile();

      const counter1 = ref1.get<CounterService>(CounterService);
      const counter2 = ref2.get<CounterService>(CounterService);

      counter1.increment();
      counter1.increment();

      expect(counter1.count).toBe(2);
      expect(counter2.count).toBe(0);

      await ref1.close();
      await ref2.close();
    });
  });

  describe('(e) a request-scoped service is fresh per request() call', () => {
    it('should create a fresh instance per request', async () => {
      const testModule = createTestModule({
        providers: [UserService, RequestIdService],
        controllers: [UserController],
      });

      const ref = await testModule.compile();

      const response1 = await ref.request('GET', '/users/info');
      const response2 = await ref.request('GET', '/users/info');

      const body1 = response1.body as { requestId: number };
      const body2 = response2.body as { requestId: number };

      expect(body1.requestId).not.toBe(body2.requestId);
      expect(body2.requestId > body1.requestId).toBe(true);

      await ref.close();
    });
  });

  describe('(f) close() triggers an OnShutdown hook', () => {
    it('should close the application cleanly', async () => {
      const shutdownLog: string[] = [];

      @Service()
      class ShutdownService implements OnShutdown {
        getValue() {
          return 'test';
        }

        onShutdown() {
          shutdownLog.push('shutdown');
        }
      }

      const testModule = createTestModule({
        providers: [ShutdownService],
      });

      const ref = await testModule.compile();
      const service = ref.get<ShutdownService>(ShutdownService);

      expect(service.getValue()).toBe('test');
      expect(shutdownLog).toEqual([]);

      await expect(ref.close()).resolves.toBeUndefined();
      expect(shutdownLog).toEqual(['shutdown']);
    });
  });

  describe('builder chaining', () => {
    it('should support multiple overrides in chain', async () => {
      class FakeService1 {
        getValue() {
          return 'fake1';
        }
      }

      class FakeService2 {
        getValue() {
          return 'fake2';
        }
      }

      @Service()
      class Service1 {
        getValue() {
          return 'real1';
        }
      }

      @Service()
      class Service2 {
        getValue() {
          return 'real2';
        }
      }

      const testModule = createTestModule({
        providers: [Service1, Service2],
      })
        .override(Service1)
        .useClass(FakeService1)
        .override(Service2)
        .useValue(new FakeService2());

      const ref = await testModule.compile();

      const s1 = ref.get<{ getValue(): string }>(Service1);
      const s2 = ref.get<{ getValue(): string }>(Service2);

      expect(s1.getValue()).toBe('fake1');
      expect(s2.getValue()).toBe('fake2');

      await ref.close();
    });
  });

  describe('(g) production-parity app.fetch(), singleton identity (C-3), and explicit bodyParser opt-in (RFC-062)', () => {
    it('does not auto-parse request bodies when bodyParser is omitted (matches production createApp)', async () => {
      @Controller('/raw')
      class RawController {
        @Post('/echo')
        submit(@Body() body: unknown) {
          return { hasBody: body !== undefined };
        }
      }
      const ref = await createTestModule({ controllers: [RawController] }).compile();
      const response = await ref.request('POST', '/raw/echo', { name: 'alice' });
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ hasBody: false });
      await ref.close();
    });

    it('parses urlencoded @Body values and keeps repeated fields as arrays when bodyParser: true', async () => {
      @Controller('/form')
      class FormController {
        @Post('/urlencoded')
        submit(@Body() body: unknown) { return body; }
      }
      const ref = await createTestModule({
        controllers: [FormController],
        bodyParser: true,
      }).compile();
      const response = await ref.request('POST', '/form/urlencoded', 'name=alice&tag=a&tag=b', {
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
      });
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ name: 'alice', tag: ['a', 'b'] });
      await ref.close();
    });

    it('rejects multipart/form-data with 415 under bodyParser: true, matching production @nextrush/body-parser', async () => {
      @Controller('/form')
      class FormController {
        @Post('/multipart')
        submit(@Body() body: unknown) { return body; }
      }
      const form = new FormData();
      form.append('name', 'alice');
      const ref = await createTestModule({
        controllers: [FormController],
        bodyParser: true,
      }).compile();
      const response = await ref.request('POST', '/form/multipart', form);
      expect(response.status).toBe(415);
      await ref.close();
    });

    it('forwards custom BodyParserOptions when bodyParser is an options object', async () => {
      @Controller('/limited')
      class LimitedController {
        @Post('/items')
        submit(@Body() body: unknown) { return body; }
      }
      const ref = await createTestModule({
        controllers: [LimitedController],
        bodyParser: { limit: 16 },
      }).compile();
      const tooLarge = await ref.request('POST', '/limited/items', { data: '0123456789abcdef0123456789' });
      expect(tooLarge.status).toBe(413);
      await ref.close();
    });

    it('shares exact singleton identity between ref.get() and controller and validates real HTTP requests', async () => {
      @Service()
      class CounterSvc {
        hits = 0;
      }

      const nameSchema = {
        '~standard': {
          version: 1 as const,
          vendor: 'test',
          validate: (val: unknown) => {
            const obj = val as Record<string, unknown> | null;
            if (!obj || typeof obj.name !== 'string') {
              return { issues: [{ message: 'name must be string' }] };
            }
            return { value: { name: obj.name.trim() } };
          },
        },
      };

      @Controller('/parity')
      class ParityController {
        static readonly inject = [CounterSvc] as const;
        constructor(private readonly counter: CounterSvc) {}

        @Post('/items')
        @Validate(nameSchema)
        create(@Body() body: { name: string }, @Query('tag') tag?: string) {
          this.counter.hits++;
          return { name: body.name, tag: tag ?? null, hits: this.counter.hits };
        }
      }

      const ref = await createTestModule({
        providers: [CounterSvc],
        controllers: [ParityController],
        bodyParser: true,
      }).compile();

      const singleton = ref.get(CounterSvc);
      const ok = await ref.request('POST', '/parity/items', { name: '  nextrush  ' }, {
        query: { tag: 'v4' },
      });
      expect(ok.status).toBe(200);
      expect(ok.body).toEqual({ name: 'nextrush', tag: 'v4', hits: 1 });
      expect(singleton.hits).toBe(1);

      const bad = await ref.request('POST', '/parity/items', { name: 123 });
      expect(bad.status).toBe(400);

      await ref.close();
    });

    it('supports flat ModuleProviderInput (useValue, useClass, useFactory) and createToken()', async () => {
      const CONFIG_TOKEN = createToken<{ env: string }>('TEST_CONFIG');
      const GREETER_TOKEN = createToken<string>('TEST_GREETER');

      @Controller('/flat')
      class FlatController {
        static readonly inject = [GREETER_TOKEN] as const;
        constructor(private readonly greeting: string) {}

        @Get('/hello')
        hello() {
          return { greeting: this.greeting };
        }
      }

      const ref = await createTestModule({
        providers: [
          { provide: CONFIG_TOKEN, useValue: { env: 'staging' } },
          {
            provide: GREETER_TOKEN,
            useFactory: (cfg: { env: string }) => `hello:${cfg.env}`,
            inject: [CONFIG_TOKEN],
          },
        ],
        controllers: [FlatController],
      }).compile();

      const res = await ref.request<{ greeting: string }>('GET', '/flat/hello');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ greeting: 'hello:staging' });
      await ref.close();
    });

    it('rejects urlencoded __proto__ and constructor keys with 400 under bodyParser: true, matching production', async () => {
      @Controller('/form')
      class FormController {
        @Post('/submit')
        submit(@Body() body: Record<string, unknown>) {
          return body;
        }
      }

      const ref = await createTestModule({
        controllers: [FormController],
        bodyParser: true,
      }).compile();
      const res = await ref.request(
        'POST',
        '/form/submit',
        '__proto__=a&constructor=val&ok=1',
        { headers: { 'content-type': 'application/x-www-form-urlencoded' } }
      );
      expect(res.status).toBe(400);
      await ref.close();
    });
  });
});
