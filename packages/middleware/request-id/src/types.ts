/**
 * @deprecated Use `Middleware` from `@nextrush/types` instead.
 */
export type Middleware<TContext = unknown> = (
  ctx: TContext,
  next?: () => Promise<void>
) => void | Promise<void>;

export interface RequestIdContext {
  state: Record<string, unknown>;
  get: (name: string) => string | undefined;
  set: (name: string, value: string) => void;
  next: () => Promise<void>;
}

export type IdGenerator = () => string;

export type IdValidator = (id: string) => boolean;

export interface RequestIdOptions {
  /** @default 'X-Request-Id' */
  header?: string;
  /** @default crypto.randomUUID() */
  generator?: IdGenerator;
  /** @default false */
  trustIncoming?: boolean;
  /** @default UUID format validator */
  validator?: IdValidator;
  /** @default 128 */
  maxLength?: number;
  /** @default 'requestId' */
  stateKey?: string;
  /** @default true */
  exposeHeader?: boolean;
}

export type CorrelationIdOptions = Omit<RequestIdOptions, 'header' | 'stateKey'>;

export type TraceIdOptions = Omit<RequestIdOptions, 'header' | 'stateKey'>;
