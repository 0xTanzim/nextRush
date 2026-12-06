import type { Middleware } from '@nextrush/types';

/**
 * Returning `false`, throwing, or exceeding `checkTimeoutMs` is treated as failing.
 * Receives an `AbortSignal` aborted when `checkTimeoutMs` elapses.
 */
export type CheckFn = (signal?: AbortSignal) => boolean | Promise<boolean>;

export interface HealthOptions {
  /** @default '/livez' */
  livezPath?: string;

  /** @default '/readyz' */
  readyzPath?: string;

  /** @default 5000 */
  checkTimeoutMs?: number;
}

export interface HealthResponseBody {
  status: 'ok' | 'error';
  /** Populated only on `/readyz` responses. */
  checks?: Record<string, boolean>;
}

export interface HealthInstance {
  middleware: Middleware;

  /** Registering a check with an existing name replaces the previous one. */
  registerCheck: (name: string, check: CheckFn) => void;
}
