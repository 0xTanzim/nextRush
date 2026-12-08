import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Context } from '@nextrush/types';
import {
  CardinalityGuard,
  DEFAULT_MAX_SERIES,
  REDACTED_ERROR_VALUE,
  REDACTED_VALUE,
  createRedactor,
  formatTimingMs,
  isForbiddenProtoKey,
  isSuspectHighCardinalityKey,
  sanitizeTimingDescription,
  sanitizeTimingMetricName,
  serverTiming,
} from '../index';
import { scrubSecretString } from '../core/redactor';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('secret scrubbing', () => {
  it('leaves short and separator-free values alone', () => {
    expect(scrubSecretString('short')).toBe('short');
    expect(scrubSecretString('abcdefgh')).toBe('abcdefgh');
  });

  it('redacts every recognised secret shape', () => {
    expect(scrubSecretString('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig')).toBe(REDACTED_VALUE);
    expect(scrubSecretString('abcdefg-xoxb-12345')).toBe(REDACTED_VALUE);
    expect(scrubSecretString('abcdefg sk_live_abc')).toBe(REDACTED_VALUE);
    expect(scrubSecretString('-----BEGIN KEY-----')).toBe(REDACTED_VALUE);
    expect(scrubSecretString('AKIAABCDEFGHIJKLMNOP')).toBe(REDACTED_VALUE);
    expect(scrubSecretString('Bearer abcdefgh')).toBe(`Bearer ${REDACTED_VALUE}`);
    expect(scrubSecretString('basic abcdefgh')).toBe(REDACTED_VALUE);
    expect(scrubSecretString('prefix basic abcdefgh')).toBe(`prefix Basic ${REDACTED_VALUE}`);
    expect(scrubSecretString('prefix bearer abcdefgh')).toBe(`prefix Bearer ${REDACTED_VALUE}`);
    expect(scrubSecretString('https://user:pass@host/path')).toBe(`https://${REDACTED_VALUE}@host/path`);
  });
});

describe('redactor attribute and header rules', () => {
  it('detects denied headers and strips URL query strings', () => {
    const redactor = createRedactor();
    expect(redactor.isDeniedHeader('Authorization')).toBe(true);
    expect(redactor.isDeniedHeader('X-Custom')).toBe(false);
    expect(redactor.redactUrl('https://api.example.com/path?token=abc')).toBe('https://api.example.com/path');
    expect(redactor.redactUrl('https://api.example.com/path')).toBe('https://api.example.com/path');

    const keepQuery = createRedactor({ captureQueryString: true });
    expect(keepQuery.redactUrl('https://api.example.com/p?x=1')).toBe('https://api.example.com/p?x=1');
  });

  it('redacts denied header values and scrubs the rest', () => {
    const redactor = createRedactor();
    expect(redactor.redactHeader('authorization', 'Bearer x')).toBe(REDACTED_VALUE);
    expect(redactor.redactHeader('x-trace', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig')).toBe(REDACTED_VALUE);
  });

  it('drops prototype keys and undefined header values', () => {
    const redactor = createRedactor();
    const headers = JSON.parse(
      '{"__proto__":"x","constructor":"y","prototype":"z","authorization":"Bearer a","x-ok":"v"}',
    ) as Record<string, string | undefined>;
    headers['x-gone'] = undefined;
    const out = redactor.redactHeaders(headers);
    expect(out.__proto__).toBeUndefined();
    expect(Object.hasOwn(out, 'constructor')).toBe(false);
    expect(Object.hasOwn(out, 'prototype')).toBe(false);
    expect(out.authorization).toBe(REDACTED_VALUE);
    expect(out['x-ok']).toBe('v');
    expect(Object.hasOwn(out, 'x-gone')).toBe(false);
  });

  it('redacts sensitive attribute keys and prompt/body/query payloads', () => {
    const redactor = createRedactor();
    expect(redactor.redactAttributeValue('password', 'hunter2')).toBe(REDACTED_VALUE);
    expect(redactor.redactAttributeValue('http.request.body', { a: 1 })).toBe(REDACTED_VALUE);
    expect(redactor.redactAttributeValue('url.query', 'a=1')).toBe(REDACTED_VALUE);
    expect(redactor.redactAttributeValue('gen_ai.prompt', 'hello')).toBe(REDACTED_VALUE);
    expect(redactor.redactAttributeValue('http.request.header.authorization', 'Bearer a')).toBe(
      REDACTED_VALUE,
    );
    expect(redactor.redactAttributeValue('http.request.header.x-ok', 'v')).toBe('v');
  });

  it('converts attribute primitives and guards against hostile values', () => {
    const redactor = createRedactor();
    expect(redactor.redactAttributeValue('a', null)).toBeUndefined();
    expect(redactor.redactAttributeValue('a', undefined)).toBeUndefined();
    expect(redactor.redactAttributeValue('a', 3)).toBe(3);
    expect(redactor.redactAttributeValue('a', Number.NaN)).toBe('NaN');
    expect(redactor.redactAttributeValue('a', true)).toBe(true);
    expect(redactor.redactAttributeValue('a', 10n)).toBe('10');
    expect(redactor.redactAttributeValue('a', { nested: 1 })).toBe('{"nested":1}');
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(redactor.redactAttributeValue('a', circular)).toBe(REDACTED_ERROR_VALUE);
  });

  it('supports a custom redactor and survives a throwing one', () => {
    const custom = createRedactor({ redactAttribute: (key, value) => `${key}:${String(value)}` });
    expect(custom.redactAttributeValue('k', 1)).toBe('k:1');
    const throwing = createRedactor({
      redactAttribute: () => {
        throw new Error('redactor exploded');
      },
    });
    expect(throwing.redactAttributeValue('k', 1)).toBe(REDACTED_ERROR_VALUE);
  });

  it('redacts attribute maps and returns undefined when every key is dropped', () => {
    const redactor = createRedactor();
    expect(redactor.redactAttributes(undefined)).toBeUndefined();
    expect(
      redactor.redactAttributes(JSON.parse('{"__proto__":"x","constructor":"y"}') as Record<string, unknown>),
    ).toBeUndefined();
    const out = redactor.redactAttributes({ ok: 'v', password: 'x' });
    expect(out?.ok).toBe('v');
    expect(out?.password).toBe(REDACTED_VALUE);
  });

  it('keeps sensitive values verbatim when scrubbing is disabled', () => {
    const redactor = createRedactor({ scrubSecrets: false });
    expect(redactor.redactHeader('x-token', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig')).toContain('eyJ');
  });
});

describe('cardinality guard', () => {
  it('normalises invalid caps to the default', () => {
    expect(new CardinalityGuard({ maxSeries: Number.NaN }).maxSeries).toBe(DEFAULT_MAX_SERIES);
    expect(new CardinalityGuard({ maxSeries: 0 }).maxSeries).toBe(DEFAULT_MAX_SERIES);
    expect(new CardinalityGuard({ maxSeries: 1.9 }).maxSeries).toBe(1);
  });

  it('recognises forbidden proto keys and suspect high-cardinality keys', () => {
    expect(isForbiddenProtoKey('__proto__')).toBe(true);
    expect(isForbiddenProtoKey('constructor')).toBe(true);
    expect(isForbiddenProtoKey('ok')).toBe(false);
    expect(isSuspectHighCardinalityKey('userId')).toBe(true);
    expect(isSuspectHighCardinalityKey('route')).toBe(false);
  });

  it('caches a resolved series for the same labels object', () => {
    const guard = new CardinalityGuard();
    const labels = { route: '/a' };
    const first = guard.resolve('requests', labels);
    const second = guard.resolve('requests', labels);
    expect(second).toBe(first);
    expect(second.overflowed).toBe(false);
  });

  it('replaces a forbidden metric name and skips undefined or proto labels', () => {
    const guard = new CardinalityGuard();
    const resolved = guard.resolve('__proto__', JSON.parse('{"__proto__":"x","ok":"1"}') as Record<string, string>);
    expect(resolved.key).toContain('__invalid_metric__');
    expect(Object.hasOwn(resolved.labels, '__proto__')).toBe(false);
  });

  it('overflows past the series cap and counts repeated overflows', () => {
    const guard = new CardinalityGuard({ maxSeries: 1 });
    const first = guard.resolve('m', { a: '1' });
    expect(first.overflowed).toBe(false);
    const second = guard.resolve('m', { a: '2' });
    expect(second.overflowed).toBe(true);
    guard.resolve('m', { a: '3' });
    expect(guard.overflowCount).toBeGreaterThanOrEqual(2);
    expect(guard.size).toBeGreaterThanOrEqual(1);
    expect(guard.resolve('m', { a: '1' }).overflowed).toBe(false);
  });

  it('warns once per suspect key through onWarn or console', () => {
    const onWarn = vi.fn();
    const guard = new CardinalityGuard({ onWarn });
    guard.resolve('m', { userId: '1' });
    guard.resolve('m', { userId: '2' });
    expect(onWarn).toHaveBeenCalledTimes(1);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const consoleGuard = new CardinalityGuard({ environment: 'test' });
    consoleGuard.resolve('m', { requestId: 'x' });
    expect(warn).toHaveBeenCalledTimes(1);

    const silent = new CardinalityGuard({ warnHighCardinalityKeys: false, onWarn });
    onWarn.mockClear();
    silent.resolve('m', { sessionId: 'y' });
    expect(onWarn).not.toHaveBeenCalled();
  });
});

describe('timing headers helpers', () => {
  it('formats durations for each precision branch', () => {
    expect(formatTimingMs(12.6, 0)).toBe('12.6');
    expect(formatTimingMs(1.234, 2)).toBe('1.23');
    expect(formatTimingMs(0.005, 2)).toBe('0.01');
    expect(formatTimingMs(2_000_000, 2)).toBe('2000000.00');
    expect(formatTimingMs(1.2346, 3)).toBe('1.235');
  });

  it('sanitises descriptions and metric names', () => {
    expect(sanitizeTimingDescription('a"b\u0001c')).toBe('a\\"bc');
    expect(sanitizeTimingMetricName('a b!c')).toBe('ab!c');
  });

  it('rejects a non-Error throw while still recording the measurement', async () => {
    const mw = serverTiming({ metric: 'app', exposeHeader: true });
    const set = vi.fn();
    const ctx = {
      status: 200,
      state: {} as Record<symbol, unknown>,
      set,
      get: () => undefined,
      next: () => {
        throw new Error('plain failure');
      },
    } as unknown as Context;
    await expect(mw(ctx, undefined)).rejects.toThrow('plain failure');
    expect(set).toHaveBeenCalledWith('Server-Timing', expect.stringContaining('app;dur='));
  });

  it('records server timing on a resolved next()', async () => {
    const mw = serverTiming({ metric: 'app.load', description: 'load', exposeHeader: true, precision: 2 });
    const set = vi.fn();
    const ctx = {
      status: 200,
      state: {} as Record<symbol, unknown>,
      set,
      get: () => undefined,
      next: async () => undefined,
    } as unknown as Context;
    await mw(ctx, async () => undefined);
    expect(set).toHaveBeenCalledWith('Server-Timing', expect.stringContaining('app.load;dur='));
    expect(set).toHaveBeenCalledWith('Server-Timing', expect.stringContaining(';desc="load"'));
  });
});
