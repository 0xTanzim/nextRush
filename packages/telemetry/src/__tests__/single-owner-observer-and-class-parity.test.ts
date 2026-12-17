import { describe, expect, it } from 'vitest';
import * as typesExports from '@nextrush/types';
import * as telemetryExports from '../index';
import { createTelemetry } from '../index';
import { TELEMETRY_CARRIER_KEY } from '@nextrush/types';
import { readActiveTraceId } from '../../../errors/src/trace-context';

describe('Single-owner TelemetryObserver and TELEMETRY_CARRIER_KEY contract', () => {
  it('removes TELEMETRY_CONTEXT_KEY from @nextrush/types and @nextrush/telemetry exports', () => {
    expect('TELEMETRY_CONTEXT_KEY' in typesExports).toBe(false);
    expect('TELEMETRY_CONTEXT_KEY' in telemetryExports).toBe(false);
  });

  it('exposes typed irPass, shutdown, flush, and mountEndpoints hooks directly on TelemetryObserver', () => {
    const tel = createTelemetry({ serviceName: 'typed-hooks' });
    const observer = tel.observer as unknown as Record<string, unknown>;
    expect(typeof observer.irPass).toBe('function');
    expect(typeof observer.shutdown).toBe('function');
    expect(typeof observer.flush).toBe('function');
    expect(typeof observer.mountEndpoints).toBe('function');
    expect(Object.getOwnPropertySymbols(tel.observer)).toEqual([]);
  });

  it('correlates active trace_id strictly from TELEMETRY_CARRIER_KEY and ignores removed legacy keys', () => {
    const activeCtx: Record<symbol, unknown> = {
      [TELEMETRY_CARRIER_KEY]: {
        token: {
          traceCtx: {
            traceId: '0123456789abcdef0123456789abcdef',
            spanId: '0123456789abcdef',
            traceFlags: 1,
            sampled: true,
          },
        },
      },
    };
    expect(readActiveTraceId(activeCtx)).toBe('0123456789abcdef0123456789abcdef');

    const legacyOnlyCtx: Record<symbol, unknown> = {
      [Symbol.for('nr.telemetry')]: {
        traceId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        spanId: 'aaaaaaaaaaaaaaaa',
        traceFlags: 1,
        sampled: true,
      },
      [Symbol.for('nr.telemetryContext')]: {
        traceId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        spanId: 'bbbbbbbbbbbbbbbb',
        traceFlags: 1,
        sampled: true,
      },
    };
    expect(readActiveTraceId(legacyOnlyCtx)).toBeUndefined();
  });
});
