import { toError } from '@nextrush/errors';
import { OBSERVE_HANDLE_KEY } from '@nextrush/types/symbols';
import type {
    EventEmitterOptions,
    EventHandler,
    EventMap,
    EventNames,
    HandlerEntry,
    TypedEventEmitter,
    Unsubscribe,
} from './types';
import { DEFAULT_EMITTER_OPTIONS, MAX_EVENT_NAME_LENGTH } from './types';

const WILDCARD = '*';
const RESOLVED_VOID: Promise<void> = Promise.resolve();

interface ObserveTraceHandle {
  trace?: <R>(
    name: string,
    fn: (span: unknown) => R,
    options?: {
      kind?: 'INTERNAL' | 'SERVER' | 'CLIENT' | 'PRODUCER' | 'CONSUMER';
      attributes?: Record<string, string | number | boolean>;
    }
  ) => R;
}

function getObserveHandle(app?: EventEmitterOptions['app']): ObserveTraceHandle | undefined {
  if (app?.capabilities === undefined) return undefined;
  try {
    const handle = app.capabilities.get(OBSERVE_HANDLE_KEY);
    if (typeof handle === 'object' && handle !== null && typeof (handle as ObserveTraceHandle).trace === 'function') {
      return handle;
    }
  } catch {
    void 0;
  }
  return undefined;
}

function withAxError<E extends Error>(err: E, code: string, fix: string): E & { code: string; status: number; fix: string } {
  return Object.assign(err, { code, status: 400, fix });
}

const emitterAppBinders = new WeakMap<object, (app: EventEmitterOptions['app']) => void>();

export function bindEmitterApp(emitter: object, app: EventEmitterOptions['app']): void {
  emitterAppBinders.get(emitter)?.(app);
}

export class EventEmitter<T extends EventMap = EventMap> implements TypedEventEmitter<T> {
  private readonly handlers = new Map<string, Set<HandlerEntry>>();
  private hasWildcard = false;
  private patternCount = 0;
  private options: Required<Omit<EventEmitterOptions, 'onError' | 'app'>> & {
    onError?: EventEmitterOptions['onError'];
    app?: EventEmitterOptions['app'];
  };

  constructor(options: EventEmitterOptions = {}) {
    this.options = {
      ...DEFAULT_EMITTER_OPTIONS,
      ...options,
    };
    emitterAppBinders.set(this, (app) => {
      this.options.app = app;
    });
  }

  private validateEventName(event: string): void {
    if (typeof event !== 'string' || event.length === 0) {
      throw withAxError(
        new TypeError('Event name must be a non-empty string'),
        'EVENTS_INVALID_NAME',
        'Pass a non-empty string event name (e.g. "user.created").'
      );
    }
    if (event.length > MAX_EVENT_NAME_LENGTH) {
      throw withAxError(
        new RangeError(
          `Event name exceeds maximum length of ${String(MAX_EVENT_NAME_LENGTH)} characters`
        ),
        'EVENTS_NAME_TOO_LONG',
        `Shorten the event name to at most ${String(MAX_EVENT_NAME_LENGTH)} characters.`
      );
    }
  }

  on<K extends EventNames<T>>(event: K, handler: EventHandler<T[K]>): Unsubscribe {
    return this.addHandler(event, handler, false, false);
  }

  once<K extends EventNames<T>>(event: K, handler: EventHandler<T[K]>): Unsubscribe {
    return this.addHandler(event, handler, true, false);
  }

  prepend<K extends EventNames<T>>(event: K, handler: EventHandler<T[K]>): Unsubscribe {
    return this.addHandler(event, handler, false, true);
  }

  prependOnce<K extends EventNames<T>>(event: K, handler: EventHandler<T[K]>): Unsubscribe {
    return this.addHandler(event, handler, true, true);
  }

  off<K extends EventNames<T>>(event: K, handler: EventHandler<T[K]>): void {
    const handlers = this.handlers.get(event);
    if (!handlers) return;

    for (const entry of handlers) {
      if (entry.handler === handler) {
        handlers.delete(entry);
        break;
      }
    }

    if (handlers.size === 0) {
      this.handlers.delete(event);
      if (event === WILDCARD) this.hasWildcard = false;
      else if (event.endsWith(':*')) this.patternCount--;
    }
  }

  emit<K extends EventNames<T>>(event: K, data: T[K]): Promise<void> {
    const directHandlers = this.handlers.get(event);
    const handle = getObserveHandle(this.options.app);

    const runEmit = (): Promise<void> => {
      if (!this.hasWildcard && this.patternCount === 0) {
        if (directHandlers === undefined || directHandlers.size === 0) {
          return RESOLVED_VOID;
        }
        return this.emitDirectSync(event, directHandlers, data, handle);
      }

      return this.emitWithPatterns(event, directHandlers, data, handle);
    };

    if (handle?.trace !== undefined) {
      return handle.trace(`event.emit ${event}`, runEmit, {
        kind: 'PRODUCER',
        attributes: {
          'messaging.system': 'nextrush.events',
          'messaging.destination.name': event,
        },
      });
    }

    return runEmit();
  }

  private emitDirectSync(
    event: string,
    directHandlers: Set<HandlerEntry>,
    data: unknown,
    handle: ObserveTraceHandle | undefined
  ): Promise<void> {
    let promises: Promise<void>[] | undefined;
    let errors: Error[] | undefined;

    const invokeEntry = (entry: HandlerEntry): unknown => {
      if (handle?.trace !== undefined) {
        return handle.trace(`event.process ${event}`, () => entry.handler(data), {
          kind: 'CONSUMER',
          attributes: {
            'messaging.system': 'nextrush.events',
            'messaging.destination.name': event,
          },
        });
      }
      return entry.handler(data);
    };

    if (directHandlers.size === 1) {
      const entry = directHandlers.values().next().value!;
      if (entry.once) {
        directHandlers.delete(entry);
        this.handlers.delete(event);
      }
      try {
        const result = invokeEntry(entry);
        if (result !== undefined && result !== null && typeof (result as Promise<void>).then === 'function') {
          promises = [
            (result as Promise<void>).catch((error: unknown) => {
              this.handleExecutionError(event, error, (errors ??= []));
            }),
          ];
        }
      } catch (error) {
        this.handleExecutionError(event, error, (errors ??= []));
      }
    } else {
      const snapshot = Array.from(directHandlers);
      for (const entry of snapshot) {
        if (entry.once) {
          directHandlers.delete(entry);
          if (directHandlers.size === 0) {
            this.handlers.delete(event);
          }
        }

        try {
          const result = invokeEntry(entry);
          if (result !== undefined && result !== null && typeof (result as Promise<void>).then === 'function') {
            promises ??= [];
            promises.push(
              (result as Promise<void>).catch((error: unknown) => {
                this.handleExecutionError(event, error, (errors ??= []));
              })
            );
          }
        } catch (error) {
          this.handleExecutionError(event, error, (errors ??= []));
        }
      }
    }

    if (promises !== undefined) {
      return Promise.allSettled(promises).then(() => {
        if (!this.options.errorIsolation && errors !== undefined && errors.length > 0) {
          throw new AggregateError(
            errors,
            `${String(errors.length)} handler(s) failed for event '${event}'`
          );
        }
      });
    }

    if (!this.options.errorIsolation && errors !== undefined && errors.length > 0) {
      return Promise.reject(
        new AggregateError(
          errors,
          `${String(errors.length)} handler(s) failed for event '${event}'`
        )
      );
    }

    return RESOLVED_VOID;
  }

  private handleExecutionError(event: string, error: unknown, errors: Error[]): void {
    const err = toError(error);

    if (this.options.errorIsolation) {
      if (this.options.onError) {
        try {
          this.options.onError(err, event);
        } catch {
          void 0;
        }
      } else if (
        /* eslint-disable-next-line @typescript-eslint/prefer-optional-chain -- process global may not exist in non-Node environments */
        typeof process === 'undefined' || process.env.NODE_ENV !== 'test'
      ) {
        console.error(`[nextrush/events] Handler error for '${event}':`, err);
      }
    } else {
      errors.push(err);
    }
  }

  private async emitWithPatterns(
    event: string,
    directHandlers: Set<HandlerEntry> | undefined,
    data: unknown,
    handle: ObserveTraceHandle | undefined
  ): Promise<void> {
    const promises: Promise<void>[] = [];
    const errors: Error[] = [];

    const handlersToExecute: {
      eventKey: string;
      entry: HandlerEntry;
      payload: unknown;
    }[] = [];

    if (directHandlers) {
      for (const entry of directHandlers) {
        if (entry.once) {
          directHandlers.delete(entry);
          if (directHandlers.size === 0) {
            this.handlers.delete(event);
          }
        }
        handlersToExecute.push({ eventKey: event, entry, payload: data });
      }
    }

    const wildcardHandlers = this.hasWildcard ? this.handlers.get(WILDCARD) : undefined;
    if (wildcardHandlers && event !== WILDCARD) {
      for (const entry of wildcardHandlers) {
        if (entry.once) {
          wildcardHandlers.delete(entry);
          if (wildcardHandlers.size === 0) {
            this.handlers.delete(WILDCARD);
            this.hasWildcard = false;
          }
        }
        handlersToExecute.push({
          eventKey: WILDCARD,
          entry,
          payload: { event, data },
        });
      }
    }

    if (this.patternCount > 0) {
      for (const [pattern, handlers] of this.handlers) {
        if (this.matchesPattern(event, pattern)) {
          for (const entry of handlers) {
            if (entry.once) {
              handlers.delete(entry);
              if (handlers.size === 0) {
                this.handlers.delete(pattern);
                this.patternCount--;
              }
            }
            handlersToExecute.push({
              eventKey: pattern,
              entry,
              payload: { event, data },
            });
          }
        }
      }
    }

    for (const { eventKey, entry, payload } of handlersToExecute) {
      promises.push(this.executeHandler(eventKey, entry, payload, errors, handle));
    }

    await Promise.allSettled(promises);

    if (!this.options.errorIsolation && errors.length > 0) {
      throw new AggregateError(
        errors,
        `${String(errors.length)} handler(s) failed for event '${event}'`
      );
    }
  }

  listenerCount(event?: string): number {
    if (event !== undefined) {
      return this.handlers.get(event)?.size ?? 0;
    }

    let total = 0;
    for (const handlers of this.handlers.values()) {
      total += handlers.size;
    }
    return total;
  }

  clear(event?: string): void {
    if (event !== undefined) {
      if (this.handlers.delete(event)) {
        if (event === WILDCARD) this.hasWildcard = false;
        else if (event.endsWith(':*')) this.patternCount--;
      }
    } else {
      this.handlers.clear();
      this.hasWildcard = false;
      this.patternCount = 0;
    }
  }

  eventNames(): string[] {
    return Array.from(this.handlers.keys());
  }

  listeners<K extends EventNames<T>>(event: K): EventHandler<T[K]>[] {
    const handlers = this.handlers.get(event);
    if (!handlers) return [];
    return Array.from(handlers).map((entry) => entry.handler as EventHandler<T[K]>);
  }

  hasListeners(event?: string): boolean {
    if (event !== undefined) {
      return (this.handlers.get(event)?.size ?? 0) > 0;
    }
    return this.handlers.size > 0;
  }

  setMaxListeners(n: number): this {
    if (!Number.isInteger(n) || n < 0) {
      throw withAxError(
        new RangeError('maxListeners must be a non-negative integer'),
        'EVENTS_INVALID_MAX_LISTENERS',
        'Pass a non-negative integer (0 disables the listener limit).'
      );
    }
    this.options.maxListeners = n;
    return this;
  }

  getMaxListeners(): number {
    return this.options.maxListeners;
  }

  private addHandler<D>(
    event: string,
    handler: EventHandler<D>,
    once: boolean,
    prepend: boolean
  ): Unsubscribe {
    this.validateEventName(event);

    let handlers = this.handlers.get(event);

    if (!handlers) {
      handlers = new Set();
      this.handlers.set(event, handlers);
      if (event === WILDCARD) this.hasWildcard = true;
      else if (event.endsWith(':*')) this.patternCount++;
    }

    const entry: HandlerEntry<D> = { handler, once };

    if (prepend) {
      const newHandlers = new Set<HandlerEntry>();
      newHandlers.add(entry as HandlerEntry);
      for (const existing of handlers) {
        newHandlers.add(existing);
      }
      this.handlers.set(event, newHandlers);
      handlers = newHandlers;
    } else {
      handlers.add(entry as HandlerEntry);
    }

    if (this.options.maxListeners > 0 && handlers.size > this.options.maxListeners) {
      console.warn(
        `[nextrush/events] Warning: Event '${event}' has ${String(handlers.size)} listeners. ` +
          `This might indicate a memory leak. ` +
          `Use { maxListeners: 0 } to disable this warning.`
      );
    }

    return () => {
      const currentHandlers = this.handlers.get(event);
      if (currentHandlers) {
        currentHandlers.delete(entry as HandlerEntry);
        if (currentHandlers.size === 0) {
          this.handlers.delete(event);
          if (event === WILDCARD) this.hasWildcard = false;
          else if (event.endsWith(':*')) this.patternCount--;
        }
      }
    };
  }

  private async executeHandler(
    event: string,
    entry: HandlerEntry,
    data: unknown,
    errors: Error[],
    handle: ObserveTraceHandle | undefined
  ): Promise<void> {
    try {
      if (handle?.trace !== undefined) {
        await handle.trace(`event.process ${event}`, () => entry.handler(data), {
          kind: 'CONSUMER',
          attributes: {
            'messaging.system': 'nextrush.events',
            'messaging.destination.name': event,
          },
        });
      } else {
        await entry.handler(data);
      }
    } catch (error) {
      const err = toError(error);

      if (this.options.errorIsolation) {
        if (this.options.onError) {
          try {
            this.options.onError(err, event);
          } catch {
            void 0;
          }
        } else if (
          /* eslint-disable-next-line @typescript-eslint/prefer-optional-chain -- process global may not exist in non-Node environments */
          typeof process === 'undefined' || process.env.NODE_ENV !== 'test'
        ) {
          console.error(`[nextrush/events] Handler error for '${event}':`, err);
        }
      } else {
        errors.push(err);
      }
    }
  }

  private matchesPattern(event: string, pattern: string): boolean {
    if (pattern === event || pattern === WILDCARD) {
      return false;
    }

    if (!pattern.endsWith(':*')) {
      return false;
    }

    const prefix = pattern.slice(0, -1);
    return event.startsWith(prefix);
  }
}
