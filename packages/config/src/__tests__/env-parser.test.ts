import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ConfigSourceError, parseEnvText } from '../index';

describe('parseEnvText — linear .env parser contracts and security guards', () => {
  it('parses UTF-8 BOM, CRLF, export prefix, comments outside quotes, hashes inside quotes, and multiline PEM keys', () => {
    const raw = [
      '\uFEFF# leading comment',
      'export PORT=8080 # inline comment',
      'HOST = 127.0.0.1',
      'PASSWORD="p$ss#word\\nnext"',
      "SINGLE='literal\\n$NOT_EXPANDED#ok'",
      'EMPTY=',
      'PEM="-----BEGIN PRIVATE KEY-----',
      'MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQC',
      '-----END PRIVATE KEY-----"',
      'BCRYPT=$2b$12$abcdefghijklmnopqrstuv',
    ].join('\r\n');

    const parsed = parseEnvText(raw);
    expect(Object.getPrototypeOf(parsed)).toBeNull();
    expect(parsed['PORT']).toBe('8080');
    expect(parsed['HOST']).toBe('127.0.0.1');
    expect(parsed['PASSWORD']).toBe('p$ss#word\nnext');
    expect(parsed['SINGLE']).toBe('literal\\n$NOT_EXPANDED#ok');
    expect(parsed['EMPTY']).toBe('');
    expect(parsed['PEM']).toBe(
      '-----BEGIN PRIVATE KEY-----\nMIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQC\n-----END PRIVATE KEY-----'
    );
    expect(parsed['BCRYPT']).toBe('$2b$12$abcdefghijklmnopqrstuv');
  });

  it('rejects prototype-pollution keys and enforces maxBytes / maxKeys limits', () => {
    const parsed = parseEnvText('__proto__=evil\nconstructor=evil\nprototype=evil\nSAFE=ok');
    expect(Object.keys(parsed)).toEqual(['SAFE']);
    expect(({} as Record<string, unknown>)['evil']).toBeUndefined();

    expect(() => parseEnvText('A=1\nB=2\nC=3', { maxKeys: 2 })).toThrow(ConfigSourceError);
    expect(() => parseEnvText('A=' + 'x'.repeat(100), { maxBytes: 50 })).toThrow(ConfigSourceError);
  });

  it('rejects unterminated quotes with line numbers', () => {
    expect(() => parseEnvText('OK=1\nBROKEN="unterminated')).toThrow(ConfigSourceError);
    try {
      parseEnvText('OK=1\nBROKEN="unterminated');
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigSourceError);
      expect((err as ConfigSourceError).code).toBe('CONFIG_FILE_PARSE_FAILED');
      expect((err as ConfigSourceError).message).toContain('line 2');
    }
  });

  it('round-trips arbitrary valid ASCII keys and quoted values without losing characters or polluting prototypes', () => {
    const keyArb = fc
      .stringMatching(/^[A-Z][A-Z0-9_]{0,20}$/)
      .filter((k) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype');
    const valArb = fc.string({ maxLength: 64 }).filter((s) => !s.includes('\0'));

    void fc.assert(
      fc.property(fc.uniqueArray(fc.tuple(keyArb, valArb), { selector: ([k]) => k, maxLength: 20 }), (pairs) => {
        const encoded = pairs
          .map(([k, v]) => {
            const escaped = v
              .replaceAll('\\', '\\\\')
              .replaceAll('"', '\\"')
              .replaceAll('\n', '\\n')
              .replaceAll('\r', '\\r')
              .replaceAll('\t', '\\t');
            return `${k}="${escaped}"`;
          })
          .join('\n');

        const parsed = parseEnvText(encoded);
        expect(Object.getPrototypeOf(parsed)).toBeNull();
        for (const [k, v] of pairs) {
          expect(parsed[k]).toBe(v);
        }
      }),
      { seed: 20261231, numRuns: 100 }
    );
  });
});
