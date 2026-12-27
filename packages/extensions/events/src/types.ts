export const MAX_EVENT_NAME_LENGTH = 256;

export const VALID_PROPERTY_NAME = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/;

export type EventHandler<T = unknown> = (data: T) => void | Promise<void>;

export interface HandlerEntry<T = unknown> {
  readonly handler: EventHandler<T>;
  readonly once: boolean;
}

export type EventMap = Record<string, unknown>;

export type EventNames<T extends EventMap> = keyof T & string;

export interface EventEmitterOptions {
  app?: {
    readonly capabilities?: {
      // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
      get<T>(key: symbol | string): T | undefined;
    };
  };
  maxListeners?: number;
  errorIsolation?: boolean;
  onError?: (error: Error, eventName: string) => void;
}

export const DEFAULT_EMITTER_OPTIONS: Required<
  Omit<EventEmitterOptions, 'onError' | 'app'>
> = {
  maxListeners: 10,
  errorIsolation: true,
};

export type Unsubscribe = () => void;

export interface TypedEventEmitter<T extends EventMap = EventMap> {
  on<K extends EventNames<T>>(event: K, handler: EventHandler<T[K]>): Unsubscribe;

  once<K extends EventNames<T>>(event: K, handler: EventHandler<T[K]>): Unsubscribe;

  off<K extends EventNames<T>>(event: K, handler: EventHandler<T[K]>): void;

  emit<K extends EventNames<T>>(event: K, data: T[K]): Promise<void>;

  listenerCount(event?: string): number;

  clear(event?: string): void;

  eventNames(): string[];

  listeners<K extends EventNames<T>>(event: K): EventHandler<T[K]>[];

  hasListeners(event?: string): boolean;

  setMaxListeners(n: number): this;

  getMaxListeners(): number;
}
