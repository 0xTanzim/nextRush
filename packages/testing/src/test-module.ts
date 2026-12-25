import { Application } from '@nextrush/core';
import { Router } from '@nextrush/router';
import { createContainer } from '@nextrush/di';
import type { CompiledContainer, Container, Constructor, Token } from '@nextrush/di';
import { registerControllers } from '@nextrush/class';
import type {
  FilterInput,
  GuardInput,
  InterceptorInput,
  MiddlewareFn,
  ModuleProviderInput,
  RegisteredApplication,
} from '@nextrush/class';
import { BODY_READER } from '@nextrush/http-codec/symbols';
import type { BodyReaderCarrier, Container as CoreContainer } from '@nextrush/types';

type FactoryFn = (...args: unknown[]) => unknown;

interface OverrideConfig {
  token: Token;
  hasValue?: boolean;
  useValue?: unknown;
  useClass?: Constructor;
  useFactory?: FactoryFn;
  useFactoryInjects?: Token[];
}

interface OverrideBuilder {
  useValue(value: unknown): TestModuleBuilder;
  useClass(cls: Constructor): TestModuleBuilder;
  useFactory(fn: FactoryFn, inject?: Token[]): TestModuleBuilder;
}

export interface TestModuleConfig {
  controllers?: Constructor[];
  providers?: ModuleProviderInput[];
  prefix?: string;
  guards?: GuardInput[];
  interceptors?: InterceptorInput[];
  middlewares?: MiddlewareFn[];
  filters?: FilterInput[];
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

  constructor(
    private readonly app: Application,
    private readonly container: Container,
    registered: RegisteredApplication,
  ) {
    this.compiled = registered.compiled;
  }

  get<T>(token: Token<T>): T {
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

    const req = new Request(url.toString(), {
      method: upperMethod,
      headers,
      body: initBody,
    });
    const response = await this.app.fetch(req);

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
    await this.app.close();
  }
}

export class TestModuleBuilder {
  private readonly overrides = new Map<Token, OverrideConfig>();
  private readonly config: TestModuleConfig;

  constructor(config: TestModuleConfig = {}) {
    this.config = config;
  }

  override(token: Token): OverrideBuilder {
    return {
      useValue: (value: unknown): TestModuleBuilder => {
        this.overrides.set(token, { token, hasValue: true, useValue: value });
        return this;
      },

      useClass: (cls: Constructor): TestModuleBuilder => {
        this.overrides.set(token, { token, useClass: cls });
        return this;
      },

      useFactory: (fn: FactoryFn, inject?: Token[]): TestModuleBuilder => {
        this.overrides.set(token, { token, useFactory: fn, useFactoryInjects: inject });
        return this;
      },
    };
  }

  async compile(): Promise<TestModuleRef> {
    const container = createContainer();

    for (const provider of this.config.providers ?? []) {
      registerProvider(provider, container);
    }

    for (const override of this.overrides.values()) {
      registerOverride(override, container);
    }

    await container.bootstrap();

    const router = new Router();
    const app = new Application({ router, container: container as unknown as CoreContainer });

    app.use(async (ctx, next) => {
      if (
        ctx.body === undefined &&
        (ctx as BodyReaderCarrier)[BODY_READER] === undefined &&
        ctx.method !== 'GET' &&
        ctx.method !== 'HEAD'
      ) {
        const ct = ctx.get('content-type') ?? '';
        if (ct.includes('application/json') || ct.includes('+json')) {
          ctx.body = await ctx.bodySource.json();
        } else if (ct.startsWith('application/x-www-form-urlencoded')) {
          const params = new URLSearchParams(await ctx.bodySource.text());
          const body = Object.create(null) as Record<string, string | string[]>;
          for (const [key, value] of params) {
            const current = body[key];
            if (current === undefined) body[key] = value;
            else if (Array.isArray(current)) current.push(value);
            else body[key] = [current, value];
          }
          ctx.body = body;
        } else if (ct.startsWith('multipart/form-data')) {
          const u8 = await ctx.bodySource.buffer();
          const exactBytes = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
          const formRequest = new Request('http://localhost', {
            method: 'POST',
            headers: { 'content-type': ct },
            body: exactBytes,
          });
          const form = await formRequest.formData();
          const body = Object.create(null) as Record<string, FormDataEntryValue | FormDataEntryValue[]>;
          for (const [key, value] of form) {
            const current = body[key];
            if (current === undefined) body[key] = value;
            else if (Array.isArray(current)) current.push(value);
            else body[key] = [current, value];
          }
          ctx.body = body;
        } else if (ct.startsWith('text/')) {
          ctx.body = await ctx.bodySource.text();
        }
      }
      await next();
    });

    const registered = registerControllers(
      app as unknown as Parameters<typeof registerControllers>[0],
      this.config.controllers ?? [],
      {
        container,
        prefix: this.config.prefix,
        guards: this.config.guards,
        interceptors: this.config.interceptors,
        middlewares: this.config.middlewares,
        filters: this.config.filters,
      },
    );

    await registered.init();

    return new TestModuleRef(app, container, registered);
  }
}

function registerProvider(provider: ModuleProviderInput, container: Container): void {
  if (typeof provider === 'function') {
    container.register(provider, { useClass: provider });
    return;
  }

  const options =
    provider.scope !== undefined || provider.multi !== undefined
      ? {
          ...(provider.scope !== undefined ? { scope: provider.scope } : {}),
          ...(provider.multi !== undefined ? { multi: provider.multi } : {}),
        }
      : undefined;

  if ('useValue' in provider) {
    container.register(provider.provide, { useValue: provider.useValue }, options);
    return;
  }
  if ('useClass' in provider) {
    container.register(provider.provide, { useClass: provider.useClass }, options);
    return;
  }
  container.register(
    provider.provide,
    {
      useFactory: provider.useFactory as (...deps: unknown[]) => unknown,
      ...(provider.inject !== undefined ? { inject: provider.inject } : {}),
    },
    options,
  );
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
