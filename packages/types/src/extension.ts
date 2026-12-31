import type { Middleware } from './context';
import type { Container } from './container';
import type { Logger } from './logger';

export interface ExtensionHost {
  use(middleware: Middleware): this;
  hasDecorator(name: string): boolean;
}

export interface ExtensionContext {
  readonly app: ExtensionHost;
  readonly logger: Logger;
  readonly container?: Container;
  readonly env: 'development' | 'production' | 'test';
  readonly name: string;
  decorate(name: string, value: unknown): void;
}

export interface TeardownContext {
  readonly signal: AbortSignal;
  readonly deadlineMs: number;
  remainingMs(): number;
}

export interface Extension<TDecorated = Record<string, never>> {
  readonly name: string;
  /** Asserted at `app.ready()` in registration order; not auto-sorted. */
  readonly needs?: readonly string[];
  setup(ctx: ExtensionContext): void | Promise<void>;
  /** Runs once per lifecycle epoch after a long-lived server starts listening; never during `app.ready()` or fetch-only dispatch. */
  onServe?(): void | Promise<void>;
  destroy?(ctx: TeardownContext): void | Promise<void>;
  readonly __decorated?: TDecorated;
}
