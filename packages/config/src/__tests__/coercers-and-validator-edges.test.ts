import { describe, expect, it } from 'vitest';
import {
  env,
  parseEnvBool,
  parseEnvCsv,
  parseEnvJson,
  parseEnvNumber,
  parseEnvPort,
} from '../coercers';
import { ConfigError, ConfigValidationError } from '../errors';
import { isEnvFieldMap, validateAsync, validateSync } from '../validator';

describe('env coercers edge contracts', () => {
  it('parses boolean variants and rejects unsupported inputs', () => {
    expect(parseEnvBool(true)).toBe(true);
    expect(parseEnvBool(false)).toBe(false);
    expect(parseEnvBool(1)).toBe(true);
    expect(parseEnvBool(0)).toBe(false);
    for (const val of ['true', '1', 'YES', ' on ']) expect(parseEnvBool(val)).toBe(true);
    for (const val of ['false', '0', 'NO', ' off ']) expect(parseEnvBool(val)).toBe(false);

    for (const bad of [2, -1, 'maybe', {}, null, undefined]) {
      expect(() => parseEnvBool(bad)).toThrow(ConfigError);
    }
  });

  it('parses numbers normalizing -0 and rejecting non-finite or empty values', () => {
    expect(Object.is(parseEnvNumber(-0), 0)).toBe(true);
    expect(Object.is(parseEnvNumber('-0'), 0)).toBe(true);
    expect(parseEnvNumber(42.5)).toBe(42.5);
    expect(parseEnvNumber(' 3.14 ')).toBe(3.14);

    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, '', '   ', 'abc', true, null]) {
      expect(() => parseEnvNumber(bad)).toThrow(ConfigError);
    }
  });

  it('parses strictly base-10 ports within 1..65535', () => {
    expect(parseEnvPort(80)).toBe(80);
    expect(parseEnvPort(' 65535 ')).toBe(65535);

    for (const bad of [0, 65536, 3.14, '0x50', '-80', '80a', '', null, true]) {
      expect(() => parseEnvPort(bad)).toThrow(ConfigError);
    }
  });

  it('parses CSV strings and arrays while rejecting non-string items', () => {
    expect(parseEnvCsv(' a, , b ,c ')).toEqual(['a', 'b', 'c']);
    expect(parseEnvCsv('a|b| |c', '|')).toEqual(['a', 'b', 'c']);
    expect(parseEnvCsv([' x ', '', 'y'])).toEqual(['x', 'y']);

    expect(() => parseEnvCsv(['ok', 123])).toThrow(ConfigError);
    expect(() => parseEnvCsv(42)).toThrow(ConfigError);
  });

  it('parses JSON strings and objects while stripping forbidden keys', () => {
    expect(parseEnvJson('{"ok":true}')).toEqual({ ok: true });
    expect(parseEnvJson({ ok: true })).toEqual({ ok: true });

    const sanitized = parseEnvJson('{"a":1,"__proto__":{"polluted":true}}') as Record<string, unknown>;
    expect(sanitized.a).toBe(1);
    expect(Object.hasOwn(sanitized, '__proto__')).toBe(false);

    expect(() => parseEnvJson('{bad')).toThrow(ConfigError);
    expect(() => parseEnvJson(null)).toThrow(ConfigError);
    expect(() => parseEnvJson(42)).toThrow(ConfigError);
  });

  it('enforces string trim, minLength, maxLength, and global regex reset', () => {
    const field = env.string({ trim: true, minLength: 2, maxLength: 5, pattern: /^[a-z]+$/g });
    expect(field.parse('  abc  ', 'KEY')).toBe('abc');
    expect(field.parse('xyz', 'KEY')).toBe('xyz');

    expect(() => field.parse(123, 'KEY')).toThrow(ConfigError);
    expect(() => field.parse('a', 'KEY')).toThrow(ConfigError);
    expect(() => field.parse('abcdef', 'KEY')).toThrow(ConfigError);
    expect(() => field.parse('123', 'KEY')).toThrow(ConfigError);
  });

  it('enforces number and int bounds, safe integers, and -0 normalization', () => {
    const numField = env.number({ min: 1, max: 10 });
    expect(numField.parse('5', 'N')).toBe(5);
    expect(() => numField.parse('0', 'N')).toThrow(ConfigError);
    expect(() => numField.parse('11', 'N')).toThrow(ConfigError);

    const intField = env.int({ min: 0, max: 100 });
    expect(Object.is(intField.parse(-0, 'I'), 0)).toBe(true);
    expect(Object.is(intField.parse('-0', 'I'), 0)).toBe(true);
    expect(intField.parse('42', 'I')).toBe(42);

    for (const bad of [3.5, Number.MAX_SAFE_INTEGER + 1, '3.5', '999999999999999999999', '-1', '101', true]) {
      expect(() => intField.parse(bad, 'I')).toThrow(ConfigError);
    }
  });

  it('enforces URL protocols and blocks dangerous default schemes', () => {
    const defaultUrl = env.url();
    expect(defaultUrl.parse('https://nextrush.dev', 'U')).toBe('https://nextrush.dev');
    expect(() => defaultUrl.parse(123, 'U')).toThrow(ConfigError);
    expect(() => defaultUrl.parse('not-a-url', 'U')).toThrow(ConfigError);
    for (const scheme of ['javascript:alert(1)', 'vbscript:msgbox(1)', 'data:text/html,hi']) {
      expect(() => defaultUrl.parse(scheme, 'U')).toThrow(ConfigError);
    }

    const customUrl = env.url({ protocols: ['postgres:', 'postgresql:'] });
    expect(customUrl.parse('postgres://localhost/app', 'DB')).toBe('postgres://localhost/app');
    expect(() => customUrl.parse('https://example.com', 'DB')).toThrow(ConfigError);
  });

  it('enforces enum, csv minItems, json validate, port, bool, and secret minLength', () => {
    expect(env.enum(['dev', 'prod']).parse('dev', 'E')).toBe('dev');
    expect(() => env.enum(['dev', 'prod']).parse('stage', 'E')).toThrow(ConfigError);
    expect(() => env.enum(['dev', 'prod']).parse(1, 'E')).toThrow(ConfigError);

    expect(env.csv({ minItems: 2, separator: ';' }).parse('a;b', 'C')).toEqual(['a', 'b']);
    expect(() => env.csv({ minItems: 2 }).parse('only-one', 'C')).toThrow(ConfigError);

    expect(env.json({ validate: (v) => ({ count: Number((v as { count: string }).count) }) }).parse('{"count":"3"}', 'J')).toEqual({ count: 3 });
    expect(env.port().parse('8080', 'P')).toBe(8080);
    expect(env.bool().parse('yes', 'B')).toBe(true);

    const secret = env.secret({ minLength: 4 });
    expect(secret.secret).toBe(true);
    expect(secret.parse('abcd', 'S')).toBe('abcd');
    expect(() => secret.parse(123, 'S')).toThrow(ConfigError);
    expect(() => secret.parse('ab', 'S')).toThrow(ConfigError);
  });
});

describe('validator sync/async edge contracts', () => {
  const emptySources = new Map<string, string>();
  const emptySecrets = new Set<string>();

  it('distinguishes empty/valid env field maps from invalid inputs', () => {
    expect(isEnvFieldMap({})).toBe(true);
    expect(isEnvFieldMap({ PORT: env.port() })).toBe(true);
    expect(isEnvFieldMap(null)).toBe(false);
    expect(isEnvFieldMap([])).toBe(false);
    expect(isEnvFieldMap({ PORT: 3000 })).toBe(false);
  });

  it('handles env field defaults, optionals, prefixes, and non-Error throws', () => {
    const schema = {
      PORT: env.port({ default: 3000 }),
      NOTE: env.string({ optional: true }),
      REQ: env.string(),
    };
    const ok = validateSync(schema, { REQ: 'hi' }, emptySources, 'APP_', emptySecrets);
    expect(ok.value).toEqual({ PORT: 3000, NOTE: undefined, REQ: 'hi' });
    expect(ok.defaultKeys.has('PORT')).toBe(true);

    expect(() => validateSync(schema, {}, emptySources, 'APP_', emptySecrets)).toThrow(
      ConfigValidationError
    );

    const throwingSpec = {
      BAD: {
        ...env.string(),
        parse: () => {
          throw 'boom';
        },
      },
    };
    expect(() => validateSync(throwingSpec, { BAD: 'x' }, emptySources, undefined, emptySecrets)).toThrow(
      ConfigValidationError
    );
  });

  it('rejects unrecognized ~standard, malformed results, async in sync mode, and non-plain outputs', async () => {
    const badStandard = { '~standard': { version: 99 } } as never;
    expect(() => validateSync(badStandard, {}, emptySources, undefined, emptySecrets)).toThrow(
      ConfigError
    );
    await expect(validateAsync(badStandard, {}, emptySources, undefined, emptySecrets)).rejects.toThrow(
      ConfigError
    );

    const malformedStandard = {
      '~standard': {
        version: 1,
        vendor: 'mock',
        validate: () => null,
      },
    } as never;
    expect(() => validateSync(malformedStandard, {}, emptySources, undefined, emptySecrets)).toThrow(
      ConfigValidationError
    );

    const nonPlainStandard = {
      '~standard': {
        version: 1,
        vendor: 'mock',
        validate: () => ({ value: [] }),
      },
    } as never;
    expect(() => validateSync(nonPlainStandard, {}, emptySources, undefined, emptySecrets)).toThrow(
      ConfigValidationError
    );

    const badIssuesStandard = {
      '~standard': {
        version: 1,
        vendor: 'mock',
        validate: () => ({ issues: 'not-array' }),
      },
    } as never;
    expect(() => validateSync(badIssuesStandard, {}, emptySources, undefined, emptySecrets)).toThrow(
      ConfigValidationError
    );

    const asyncStandard = {
      '~standard': {
        version: 1,
        vendor: 'mock-async',
        validate: async (v: unknown) => ({ value: v }),
      },
    } as never;
    expect(() => validateSync(asyncStandard, { A: 1 }, emptySources, undefined, emptySecrets)).toThrow(
      /Asynchronous Standard Schema/
    );
    const asyncOk = await validateAsync(asyncStandard, { A: 1 }, emptySources, undefined, emptySecrets);
    expect(asyncOk.value).toEqual({ A: 1 });

    const asyncCustom = async (v: Record<string, unknown>) => v;
    expect(() => validateSync(asyncCustom, {}, emptySources, undefined, emptySecrets)).toThrow(
      /Asynchronous validator/
    );
    expect(() => validateSync(() => 'not-object' as never, {}, emptySources, undefined, emptySecrets)).toThrow(
      ConfigValidationError
    );
    expect(() => validateSync(() => {
      throw 'raw-error';
    }, {}, emptySources, undefined, emptySecrets)).toThrow(ConfigValidationError);

    expect(() => validateSync(123 as never, {}, emptySources, undefined, emptySecrets)).toThrow(
      /Invalid schema/
    );
    await expect(validateAsync(123 as never, {}, emptySources, undefined, emptySecrets)).rejects.toThrow(
      /Invalid schema/
    );
  });
});
