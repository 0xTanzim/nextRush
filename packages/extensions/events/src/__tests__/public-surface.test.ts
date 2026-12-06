import { describe, expect, expectTypeOf, it } from 'vitest';
import * as eventsApi from '../index';
import { DEFAULT_EMITTER_OPTIONS, MAX_EVENT_NAME_LENGTH, VALID_PROPERTY_NAME, VERSION } from '../index';
import type { EventEmitterOptions, EventHandler, EventMap, EventNames, EventsOptions, TypedEventEmitter, Unsubscribe, WithEvents } from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(eventsApi).sort();

    const expectedRuntime = [
      'EventEmitter',
      'VERSION',
      'createEvents',
      'events',
      'DEFAULT_EMITTER_OPTIONS',
      'MAX_EVENT_NAME_LENGTH',
      'VALID_PROPERTY_NAME',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
    expect(typeof VERSION).toBe('string');
    expect(typeof DEFAULT_EMITTER_OPTIONS).toBe('object');
    expect(typeof MAX_EVENT_NAME_LENGTH).toBe('number');
    expect(typeof VALID_PROPERTY_NAME.test).toBe('function');
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [EventEmitterOptions, EventHandler<never>, EventMap, EventNames<EventMap>, TypedEventEmitter<EventMap>, Unsubscribe, EventsOptions, WithEvents];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
