import { afterEach, describe, expect, it } from 'vitest';
import { getActiveAxCapture, registerAxCaptureProvider, type AxCaptureFn } from '../ax-capture';

describe('AX capture provider registry', () => {
  afterEach(() => {
    registerAxCaptureProvider(undefined);
  });

  it('returns undefined when no provider is registered', () => {
    expect(getActiveAxCapture()).toBeUndefined();
  });

  it('delegates dynamically to the registered provider and clears cleanly', () => {
    const first: AxCaptureFn = (target) => ({ first: target });
    const second: AxCaptureFn = (target) => ({ second: target });
    let current: AxCaptureFn | undefined = first;

    registerAxCaptureProvider(() => current);
    expect(getActiveAxCapture()).toBe(first);

    current = second;
    expect(getActiveAxCapture()).toBe(second);

    current = undefined;
    expect(getActiveAxCapture()).toBeUndefined();

    registerAxCaptureProvider(undefined);
    expect(getActiveAxCapture()).toBeUndefined();
  });
});
