import { createApp, Application, type ApplicationOptions } from '@nextrush/core';
import { Router } from '@nextrush/router';
import '@nextrush/core';

declare module '@nextrush/types' {
  interface Context {
    readonly env?: unknown;
    waitUntil(promise: Promise<unknown>): void;
  }
}

export function createUniversalApp(options?: ApplicationOptions): Application {
  return createApp({
    router: new Router(),
    ...options,
  });
}

export interface MockCloudflareExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
  readonly scheduledPromises: Promise<unknown>[];
}

export function createMockCloudflareContext(envBindings: Record<string, unknown> = {}): {
  env: Record<string, unknown>;
  ctx: MockCloudflareExecutionContext;
} {
  const scheduledPromises: Promise<unknown>[] = [];
  const ctx: MockCloudflareExecutionContext = {
    scheduledPromises,
    waitUntil(promise: Promise<unknown>) {
      scheduledPromises.push(promise);
    },
    passThroughOnException() {
    },
  };
  return { env: envBindings, ctx };
}

export interface MockVercelExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  readonly scheduledPromises: Promise<unknown>[];
}

export function createMockVercelContext(): MockVercelExecutionContext {
  const scheduledPromises: Promise<unknown>[] = [];
  return {
    scheduledPromises,
    waitUntil(promise: Promise<unknown>) {
      scheduledPromises.push(promise);
    },
  };
}

export interface MockBunServer {
  requestIP(request: Request): { address: string; port: number; family: string } | null;
  upgrade(request: Request, options?: unknown): boolean;
  port: number;
  development: boolean;
}

export function createMockBunServer(ipAddress = '192.168.1.100'): MockBunServer {
  return {
    port: 3000,
    development: true,
    requestIP(_req: Request) {
      if (!ipAddress) return null;
      return { address: ipAddress, port: 44321, family: 'IPv4' };
    },
    upgrade(_req: Request) {
      return true;
    },
  };
}

export interface MockDenoServeHandlerInfo {
  remoteAddr: {
    transport: 'tcp' | 'udp';
    hostname: string;
    port: number;
  };
}

export function createMockDenoInfo(hostname = '10.0.0.42'): MockDenoServeHandlerInfo {
  return {
    remoteAddr: {
      transport: 'tcp',
      hostname,
      port: 54321,
    },
  };
}

export function createRequest(
  urlOrPath: string,
  init?: RequestInit
): Request {
  const fullUrl = urlOrPath.startsWith('http')
    ? urlOrPath
    : `http://localhost${urlOrPath.startsWith('/') ? '' : '/'}${urlOrPath}`;
  return new Request(fullUrl, init);
}

export async function unwrapResponse(
  resOrPromise: Response | Promise<Response>
): Promise<{
  status: number;
  headers: Headers;
  text: string;
  json: <T = unknown>() => T;
}> {
  const res = await resOrPromise;
  const text = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    text,
    json: <T = unknown>() => {
      try {
        return JSON.parse(text) as T;
      } catch (e) {
        throw new Error(`Failed to parse response body as JSON. Body was: "${text}"`);
      }
    },
  };
}
