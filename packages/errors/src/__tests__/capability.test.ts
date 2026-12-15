import { describe, expect, it } from 'vitest';
import { NextRushError } from '../base';
import { CapabilityNotInitializedError } from '../capability';

describe('CapabilityNotInitializedError', () => {
  it('extends NextRushError', () => {
    const error = new CapabilityNotInitializedError('cookies', 'register cookies()');
    expect(error).toBeInstanceOf(NextRushError);
    expect(error).toBeInstanceOf(Error);
  });

  it('sets status 500 and expose false regardless of inputs', () => {
    const error = new CapabilityNotInitializedError('cookies', 'register cookies()');
    expect(error.status).toBe(500);
    expect(error.expose).toBe(false);
  });

  it('keeps the capability name available for structured handling', () => {
    const error = new CapabilityNotInitializedError('cookies', 'register cookies()');
    expect(error.capability).toBe('cookies');
  });

  it('never exposes the diagnostic to clients when serialized', () => {
    const error = new CapabilityNotInitializedError('cookies', 'secret install detail');
    const json = error.toJSON();
    expect(json.message).toBe('Internal Server Error');
    expect(json.code).toBe('COOKIES_NOT_INITIALIZED');
  });
});
