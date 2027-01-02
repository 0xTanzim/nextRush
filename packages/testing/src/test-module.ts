import { bodyParser, type BodyParserOptions } from '@nextrush/body-parser';
import { Application } from '@nextrush/core';
import { Router } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import { createContainer, normalizeProviderInput, unwrapToken } from '@nextrush/di';
import type {
  CompiledContainer,
  Container,
  Constructor,
  DependencySpec,
  InferTokens,
  Token,
  TokenInput,
} from '@nextrush/di';
import {
  getModuleMetadata,
  isDynamicModule,
  registerControllers,
  registerModuleAsync,
} from '@nextrush/class';
import type {
  AsyncModuleInput,
  FilterInput,
  GuardInput,
  InterceptorInput,
  MiddlewareFn,
  ModuleInput,
  ModuleProviderInput,
  RegisteredApplication,
  ValidateOptions,
} from '@nextrush/class';

type FactoryFn = (...args: never[]) => unknown;

interface OverrideConfig {
  token: Token;
  hasValue?: boolean;
  useValue?: unknown;
  useClass?: Constructor;
  useFactory?: FactoryFn;
  useFactoryInjects?: readonly DependencySpec[];
}

export interface OverrideBuilder<T = unknown> {
  useValue(value: T): TestModuleBuilder;
  useClass(cls: Constructor<T>): TestModuleBuilder;
  useFactory<const TDeps extends readonly DependencySpec[] = readonly []>(
    fn: (...args: InferTokens<TDeps>) => T | Promise<T>,
    inject?: TDeps,
  ): TestModuleBuilder;
}

export interface TestModuleConfig {
  imports?: readonly AsyncModuleInput[];
  controllers?: Constructor[];
  providers?: ModuleProviderInput[];
  prefix?: string;
  guards?: GuardInput[];
  interceptors?: InterceptorInput[];
  middlewares?: MiddlewareFn[];
  filters?: FilterInput[];
  bodyParser?: boolean | BodyParserOptions;
  strictScopes?: 'bubble' | 'error';
  lazySingletons?: boolean;
  validation?: ValidateOptions;
}

export interface TestRequestOptions {
  headers?: Record<string, string>;
  query?: Record<string, string | string[]>;
}

export interface TestResponse<TBody = unknown> {
  status: number;
  body: TBody;
  headers: Headers;
  response: Response;
}

export class TestModuleRef {
  readonly compiled: CompiledContainer;
  private readonly app: Application;
  private readonly container: Container;
  private readonly fetchHandler: ReturnType<typeof toFetchHandler>;

  constructor(
    app: Application,
    container: Container,
    registered: RegisteredApplication,
  ) {
    this.app = app;
    this.container = container;
    this.compiled = registered.compiled;
    this.fetchHandler = toFetchHandler(app);
  }

  get<T>(tokenInput: TokenInput<T>): T {
    const token = unwrapToken(tokenInput);
    if (this.compiled.has(token) && this.compiled.effectiveScopeOf(token) === 'singleton') {
      return this.compiled.getSingleton<T>(token);
    }
    return this.container.resolve<T>(token);
  }

  async request<TBody = unknown>(
    method: string,
    path: string,
    body?: unknown,
    options?: TestRequestOptions,
  ): Promise<TestResponse<TBody>> {
    const upperMethod = method.toUpperCase();
    const url = path.startsWith('http://') || path.startsWith('https://')
      ? new URL(path)
      : new URL(path.startsWith('/') ? path : `/${path}`, 'http://localhost');

    if (options?.query) {
      for (const [k, v] of Object.entries(options.query)) {
        if (Array.isArray(v)) {
          for (const item of v) url.searchParams.append(k, item);
        } else {
          url.searchParams.set(k, v);
        }
      }
    }

    const headers = new Headers(options?.headers);
    let initBody: BodyInit | undefined;
    if (body !== undefined && upperMethod !== 'GET' && upperMethod !== 'HEAD') {
      if (
        typeof body === 'string' ||
        body instanceof Uint8Array ||
        body instanceof ArrayBuffer ||
        body instanceof ReadableStream ||
        body instanceof FormData ||
        body instanceof URLSearchParams
      ) {
        initBody = body as BodyInit;
      } else {
        if (!headers.has('content-type')) {
          headers.set('content-type', 'application/json');
        }
        initBody = JSON.stringify(body);
      }
    }

    const reqInit: RequestInit & { duplex?: 'half' } = {
      method: upperMethod,
      headers,
      body: initBody,
    };
    if (initBody instanceof ReadableStream) {
      reqInit.duplex = 'half';
    }
    const req = new Request(url.toString(), reqInit);
    const response = await this.fetchHandler(req);

    const contentType = response.headers.get('content-type') ?? '';
    const rawText = await response.text();
    let parsedBody: unknown;
    if (rawText.length === 0) {
      parsedBody = undefined;
    } else if (contentType.includes('application/json') || contentType.includes('+json')) {
      try {
        parsedBody = JSON.parse(rawText);
      } catch {
        parsedBody = rawText;
      }
    } else {
      parsedBody = rawText;
    }

    return {
      status: response.status,
      body: parsedBody as TBody,
      headers: response.headers,
      response,
    };
  }

  async close(): Promise<void> {
    (this.fetchHandler as { dispose?: () => void }).dispose?.();
    await this.app.close();
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }
}

export class TestModuleBuilder {
  private readonly overrides = new Map<Token, OverrideConfig>();
  private readonly config: TestModuleConfig;

  constructor(config: TestModuleConfig = {}) {
    this.config = config;
  }

  override<T>(tokenInput: TokenInput<T>): OverrideBuilder<T> {
    const token = unwrapToken(tokenInput);
    return {
      useValue: (value: T): TestModuleBuilder => {
        this.overrides.set(token, { token, hasValue: true, useValue: value });
        return this;
      },

      useClass: (cls: Constructor<T>): TestModuleBuilder => {
        this.overrides.set(token, { token, useClass: cls });
        return this;
      },

      useFactory: <const TDeps extends readonly DependencySpec[] = readonly []>(
        fn: (...args: InferTokens<TDeps>) => T | Promise<T>,
        inject?: TDeps,
      ): TestModuleBuilder => {
        this.overrides.set(token, {
          token,
          useFactory: fn,
          useFactoryInjects: inject,
        });
        return this;
      },
    };
  }

  async compile(): Promise<TestModuleRef> {
    const container = createContainer();
    const hasImports = (this.config.imports?.length ?? 0) > 0;

    const router = new Router();
    const app = new Application({ router, container });

    if (this.config.bodyParser === true) {
      app.use(bodyParser());
    } else if (typeof this.config.bodyParser === 'object') {
      app.use(bodyParser(this.config.bodyParser));
    }

    let registered: RegisteredApplication;

    if (hasImports) {
      const validateImport = (raw: unknown): void => {
        if (raw === null || raw === undefined || (typeof raw !== 'function' && typeof raw !== 'object')) {
          // ax-allow: web-spec
          throw new TypeError('createTestModule() imports entries must be module classes or DynamicModule objects.');
        }
        if (typeof (raw as { then?: unknown }).then === 'function') {
          return;
        }
        const input = raw as ModuleInput;
        const isDyn = isDynamicModule(input);
        const ctor = isDyn ? input.module : input;
        if (typeof ctor !== 'function') {
          // ax-allow: web-spec
          throw new TypeError('createTestModule() DynamicModule.module must be a class constructor.');
        }
        if (!isDyn && getModuleMetadata(ctor) === undefined) {
          // ax-allow: web-spec
          throw new TypeError(`Class "${ctor.name || '<Anonymous>'}" is not decorated with @Module(...).`);
        }
      };

      for (const imp of this.config.imports ?? []) {
        validateImport(imp);
      }

      const overrideProviders: ModuleProviderInput[] = [];
      for (const override of this.overrides.values()) {
        if (override.hasValue) {
          overrideProviders.push({ provide: override.token, useValue: override.useValue, multi: false });
        } else if (override.useClass) {
          overrideProviders.push({ provide: override.token, useClass: override.useClass, multi: false });
        } else if (override.useFactory) {
          overrideProviders.push({
            provide: override.token,
            useFactory: override.useFactory,
            ...(override.useFactoryInjects !== undefined ? { inject: override.useFactoryInjects } : {}),
            multi: false,
          });
        }
      }

      class TestRootModule {
        readonly isTestRoot = true;
      }

      registered = await registerModuleAsync(
        app as unknown as Parameters<typeof registerModuleAsync>[0],
        {
          module: TestRootModule,
          imports: this.config.imports,
          controllers: this.config.controllers,
          providers: this.config.providers,
        },
        {
          container,
          prefix: this.config.prefix,
          guards: this.config.guards,
          interceptors: this.config.interceptors,
          middlewares: this.config.middlewares,
          filters: this.config.filters,
          providers: overrideProviders,
          strictScopes: this.config.strictScopes,
          lazySingletons: this.config.lazySingletons,
          validation: this.config.validation,
        },
      );
    } else {
      for (const provider of this.config.providers ?? []) {
        registerProvider(provider, container);
      }

      for (const override of this.overrides.values()) {
        registerOverride(override, container);
      }

      await container.bootstrap();

      registered = registerControllers(
        app as unknown as Parameters<typeof registerControllers>[0],
        this.config.controllers ?? [],
        {
          container,
          prefix: this.config.prefix,
          guards: this.config.guards,
          interceptors: this.config.interceptors,
          middlewares: this.config.middlewares,
          filters: this.config.filters,
          strictScopes: this.config.strictScopes,
          lazySingletons: this.config.lazySingletons,
          validation: this.config.validation,
        },
      );
    }

    await registered.init();

    return new TestModuleRef(app, container, registered);
  }
}

function registerProvider(provider: ModuleProviderInput, container: Container): void {
  const normalized = normalizeProviderInput(provider);
  container.register(normalized.provide, normalized.provider, normalized.options);
}

function registerOverride(override: OverrideConfig, container: Container): void {
  if (override.hasValue) {
    container.register(override.token, { useValue: override.useValue }, { multi: false });
    return;
  }
  if (override.useClass) {
    container.register(override.token, { useClass: override.useClass }, { multi: false });
    return;
  }
  if (override.useFactory) {
    container.register(override.token, {
      useFactory: override.useFactory,
      inject: override.useFactoryInjects,
    }, { multi: false });
  }
}

export function createTestModule(config: TestModuleConfig = {}): TestModuleBuilder {
  return new TestModuleBuilder(config);
}
