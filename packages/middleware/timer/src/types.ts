/**
 * @deprecated Use `Middleware` from `@nextrush/types` instead.
 */
export type Middleware<TContext = unknown> = (
  ctx: TContext,
  next?: () => Promise<void>
) => void | Promise<void>;

export interface TimerContext {
  state: Record<string, unknown>;
  get: (name: string) => string | undefined;
  set: (name: string, value: string) => void;
  next: () => Promise<void>;
}

export type TimeGetter = () => number;

export interface TimerOptions {
  /** @default 'X-Response-Time' */
  header?: string;
  /** @default 'ms' */
  suffix?: string;
  /**
   * Maximum: 6 (microsecond precision)
   * @default 2
   */
  precision?: number;
  /** @default 'responseTime' */
  stateKey?: string;
  /** @default false */
  exposeHeader?: boolean;
  /** @default performance.now */
  now?: TimeGetter;
}

export interface ServerTimingOptions extends Omit<TimerOptions, 'header' | 'suffix'> {
  /** @default 'total' */
  metric?: string;
  description?: string;
}

export interface TimingResult {
  duration: number;
  formatted: string;
  start: number;
  end: number;
}

export interface DetailedTimerOptions extends TimerOptions {
  /** @default false */
  detailed?: boolean;
}
