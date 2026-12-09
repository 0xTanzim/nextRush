import type { Context } from './context';

export interface AdapterContext extends Context {
  /** Marks response as committed out-of-band so the adapter skips its fallback path. */
  markResponded(): void;
}

export interface FetchContext extends AdapterContext {
  getResponse(): Response;
  waitUntil?(promise: Promise<unknown>): void;
  env?: unknown;
}

export type AdapterContextFactory<
  Args extends readonly unknown[],
  Ctx extends AdapterContext = AdapterContext,
> = (...args: Args) => Ctx;
