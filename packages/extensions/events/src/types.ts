/**
 * Maximum allowed length for event names.
 * Prevents memory issues from extremely long event names.
 */
export const MAX_EVENT_NAME_LENGTH = 256;

/**
 * Valid property name pattern for plugin integration.
 * Must be a valid JavaScript identifier.
 */
export const VALID_PROPERTY_NAME = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/;

export type EventHandler<T = unknown> = (data: T) => void | Promise<void>;

/**
 * Internal handler wrapper with metadata.
 */
export interface HandlerEntry<T = unknown> {
  readonly handler: EventHandler<T>;
  readonly once: boolean;
}

/**
 * Event map type for typed events.
 * Use Record<string, unknown> as base for flexibility.
 *
 * @example
 * ```typescript
 * interface MyEvents {
 *   'user:created': { id: string; name: string };
 *   'user:deleted': { id: string };
 * }
 * ```
 */
export type EventMap = Record<string, unknown>;

export type EventNames<T extends EventMap> = keyof T & string;

export interface EventEmitterOptions {
  /**
   * Maximum listeners per event before warning.
   * Set to 0 to disable warnings.
   *
   * @default 10
   */
  maxListeners?: number;

  /**
   * Whether to catch and isolate handler errors.
   * When true, one handler error won't affect others.
   *
   * @default true
   */
  errorIsolation?: boolean;

  /**
   * Custom error handler for isolated errors.
   */
  onError?: (error: Error, eventName: string) => void;
}

export const DEFAULT_EMITTER_OPTIONS: Required<
  Omit<EventEmitterOptions, 'onError'>
> = {
  maxListeners: 10,
  errorIsolation: true,
};

/**
 * Unsubscribe function returned by on/once.
 */
export type Unsubscribe = () => void;

/**
 * Type-safe event emitter interface.
 *
 * @template T - Event map type
 */
export interface TypedEventEmitter<T extends EventMap = EventMap> {
  on<K extends EventNames<T>>(event: K, handler: EventHandler<T[K]>): Unsubscribe;

  once<K extends EventNames<T>>(event: K, handler: EventHandler<T[K]>): Unsubscribe;

  off<K extends EventNames<T>>(event: K, handler: EventHandler<T[K]>): void;

  /**
   * Emit an event.
   *
   * @param event - Event name
   * @param data - Event data
   * @returns Promise that resolves when all handlers complete
   */
  emit<K extends EventNames<T>>(event: K, data: T[K]): Promise<void>;

  /**
   * Get listener count for an event.
   *
   * @param event - Event name (optional, returns total if omitted)
   */
  listenerCount(event?: string): number;

  /**
   * Remove all listeners for an event or all events.
   *
   * @param event - Event name (optional, clears all if omitted)
   */
  clear(event?: string): void;

  eventNames(): string[];

  listeners<K extends EventNames<T>>(event: K): EventHandler<T[K]>[];

  /**
   * Check if an event has listeners.
   *
   * @param event - Event name (optional, checks any if omitted)
   * @returns True if listeners exist
   */
  hasListeners(event?: string): boolean;

  /**
   * Set the maximum number of listeners per event.
   *
   * @param n - Maximum listeners (0 = unlimited)
   * @returns This emitter for chaining
   */
  setMaxListeners(n: number): this;

  getMaxListeners(): number;
}
