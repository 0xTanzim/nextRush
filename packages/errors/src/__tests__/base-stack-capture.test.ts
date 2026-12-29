import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpError, NextRushError } from '../base';

describe('NextRushError stack capture discipline', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps 5xx stack starting at caller site and captures via captureStackTrace once', () => {
    const orig = Error.captureStackTrace;
    let captureCalls = 0;
    const origLimit = Error.stackTraceLimit;

    if (typeof orig === 'function') {
      vi.spyOn(Error, 'captureStackTrace').mockImplementation((target, ctorOpt) => {
        captureCalls++;
        return orig.call(Error, target, ctorOpt);
      });
    }

    class ProbeError extends NextRushError {
      constructor(message: string) {
        super(message, { status: 500, expose: false });
      }
    }

    const err = new ProbeError('boom');
    expect(err.stack).toContain('ProbeError: boom');
    expect(err.stack).not.toContain('at new ProbeError');
    expect(Error.stackTraceLimit).toBe(origLimit);
    if (typeof orig === 'function') {
      expect(captureCalls).toBe(1);
    }
  });

  it('assigns synthetic stack directly on 4xx errors without reading the lazy stack getter', () => {
    const origDesc = Object.getOwnPropertyDescriptor(Error.prototype, 'stack');
    let stackGets = 0;
    if (origDesc?.configurable && typeof origDesc.get === 'function') {
      Object.defineProperty(Error.prototype, 'stack', {
        configurable: true,
        enumerable: origDesc.enumerable,
        get() {
          stackGets++;
          return origDesc.get!.call(this);
        },
        set(v: unknown) {
          if (typeof origDesc.set === 'function') {
            origDesc.set.call(this, v);
          } else {
            Object.defineProperty(this, 'stack', {
              value: v,
              writable: true,
              configurable: true,
            });
          }
        },
      });
    }

    try {
      const err = new HttpError(404, 'Not Found');
      expect(stackGets).toBe(0);
      expect(err.stack).toBe('HttpError: Not Found');
      expect(err).toBeInstanceOf(Error);
      expect(err).toBeInstanceOf(HttpError);
    } finally {
      if (origDesc) Object.defineProperty(Error.prototype, 'stack', origDesc);
    }
  });

  it('preserves stack on errors thrown by options.cause getter and handles non-writable stackTraceLimit', () => {
    const origLimit = Error.stackTraceLimit;
    const opts = {
      status: 500,
      expose: false,
      get cause(): unknown {
        throw new Error('getter-exploded');
      },
    };
    let caught: Error | undefined;
    try {
      new NextRushError('boom', opts);
    } catch (err) {
      caught = err as Error;
    }
    expect(caught?.message).toBe('getter-exploded');
    expect(caught?.stack).toContain('\n');
    expect(Error.stackTraceLimit).toBe(origLimit);

    const prevDesc = Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit');
    if (prevDesc?.configurable) {
      Object.defineProperty(Error, 'stackTraceLimit', {
        value: origLimit,
        writable: false,
        enumerable: prevDesc.enumerable,
        configurable: true,
      });
    }
    try {
      const err500 = new NextRushError('readonly-500', { status: 500, expose: false });
      expect(err500.stack).toContain('NextRushError: readonly-500');
      const err400 = new HttpError(400, 'readonly-400');
      expect(err400.stack).toBe('HttpError: readonly-400');
    } finally {
      if (prevDesc) Object.defineProperty(Error, 'stackTraceLimit', prevDesc);
    }

    const origCapture = Error.captureStackTrace;
    if (typeof origCapture === 'function') {
      (Error as { captureStackTrace?: unknown }).captureStackTrace = undefined;
      try {
        const err = new NextRushError('no-capture', { status: 500, expose: false });
        expect(err.stack).toContain('no-capture');
      } finally {
        Error.captureStackTrace = origCapture;
      }
    }
  });
});
