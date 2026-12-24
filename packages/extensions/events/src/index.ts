export { EventEmitter } from './emitter';
export type {
    EventEmitterOptions,
    EventHandler,
    EventMap,
    EventNames,
    TypedEventEmitter,
    Unsubscribe
} from './types';

import { bindEmitterApp, EventEmitter } from './emitter';
import type { EventEmitterOptions, EventMap } from './types';
import { VALID_PROPERTY_NAME } from './types';
import type { Extension, ExtensionContext } from '@nextrush/types';

declare const __VERSION__: string;
export const VERSION: string = typeof __VERSION__ !== 'undefined' ? __VERSION__ : '0.0.0';


export function createEvents<T extends EventMap = EventMap>(
  options?: EventEmitterOptions
): EventEmitter<T> {
  return new EventEmitter<T>(options);
}

export interface EventsOptions extends EventEmitterOptions {
  propertyName?: string;
}

function extractCapabilitiesHost(raw: unknown): EventEmitterOptions['app'] {
  if (
    typeof raw === 'object' &&
    raw !== null &&
    typeof (raw as { capabilities?: { get?: unknown } }).capabilities?.get === 'function'
  ) {
    return raw;
  }
  return undefined;
}

/**
 * @remarks
 * Passing a custom `propertyName` decorates `app.<propertyName>` at runtime,
 * while the static return type still exposes `.events`; cast or use
 * `WithEvents<T>` for a custom property name at the type level.
 */
export function events<T extends EventMap = EventMap>(
  options: EventsOptions = {}
): Extension<{ events: EventEmitter<T> }> {
  const { propertyName = 'events', ...emitterOptions } = options;

  if (!VALID_PROPERTY_NAME.test(propertyName)) {
    throw Object.assign(
      new TypeError(
        `Invalid property name '${propertyName}'. Must be a valid JavaScript identifier.`
      ),
      {
        code: 'EVENTS_INVALID_PROPERTY_NAME',
        status: 400,
        fix: 'Use a valid JavaScript identifier for propertyName (e.g. "events" or "appEvents").',
      }
    );
  }

  const emitter = new EventEmitter<T>(emitterOptions);
  const hasExplicitApp = emitterOptions.app !== undefined;
  let boundToContext = false;

  return {
    name: 'events',
    setup(ctx: ExtensionContext): void {
      if (!hasExplicitApp) {
        const host = extractCapabilitiesHost(ctx.app);
        if (host !== undefined) {
          bindEmitterApp(emitter, host);
          boundToContext = true;
        }
      }
      ctx.decorate(propertyName, emitter);
    },
    destroy(): void {
      if (boundToContext) {
        bindEmitterApp(emitter, undefined);
        boundToContext = false;
      }
      emitter.clear();
    },
  };
}

export { DEFAULT_EMITTER_OPTIONS, MAX_EVENT_NAME_LENGTH, VALID_PROPERTY_NAME } from './types';

export interface WithEvents<T extends EventMap = EventMap> {
  events: EventEmitter<T>;
}
