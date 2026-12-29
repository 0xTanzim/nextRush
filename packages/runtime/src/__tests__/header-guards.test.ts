import { HeaderValidationError } from '@nextrush/errors';
import { hasCtlChar } from '@nextrush/http-codec/text';
import { describe, expect, it } from 'vitest';
import { assertHeaderSafe } from '../response-state';

describe('assertHeaderSafe control-character validation', () => {
  it('rejects every C1 control character (0x80..0x9f) in string and array header values', () => {
    for (let code = 0x80; code <= 0x9f; code++) {
      const ch = String.fromCharCode(code);
      expect(
        () => assertHeaderSafe('X-Test', ch),
        `expected 0x${code.toString(16)} standalone to throw`
      ).toThrow(HeaderValidationError);
      expect(
        () => assertHeaderSafe('X-Test', `prefix${ch}suffix`),
        `expected 0x${code.toString(16)} embedded to throw`
      ).toThrow(HeaderValidationError);
      expect(
        () => assertHeaderSafe('X-Test', ['ok', `a${ch}b`]),
        `expected 0x${code.toString(16)} inside array value to throw`
      ).toThrow(HeaderValidationError);
    }

    expect(() => assertHeaderSafe('X-Nel', 'v\u0085x')).toThrow(HeaderValidationError);
    expect(() => assertHeaderSafe('X-Dcs', 'v\u0090x')).toThrow(HeaderValidationError);
    expect(() => assertHeaderSafe('X-Apc', 'v\u009fx')).toThrow(HeaderValidationError);
  });

  it('rejects C0 control chars (except HTAB), DEL, and code units above 0xff', () => {
    for (let code = 0x00; code <= 0x1f; code++) {
      if (code === 0x09) continue;
      expect(() => assertHeaderSafe('X-Test', `a${String.fromCharCode(code)}b`)).toThrow(
        HeaderValidationError
      );
    }
    expect(() => assertHeaderSafe('X-Test', 'a\u007fb')).toThrow(HeaderValidationError);
    expect(() => assertHeaderSafe('X-Test', 'a\u0100b')).toThrow(HeaderValidationError);
  });

  it('accepts HTAB, printable ASCII (0x20..0x7e), and obs-text (0xa0..0xff)', () => {
    expect(() => assertHeaderSafe('X-Tab', 'a\tb')).not.toThrow();

    for (let code = 0x20; code <= 0x7e; code++) {
      const ch = String.fromCharCode(code);
      expect(() => assertHeaderSafe('X-Ascii', `a${ch}b`)).not.toThrow();
    }

    for (let code = 0xa0; code <= 0xff; code++) {
      const ch = String.fromCharCode(code);
      expect(
        () => assertHeaderSafe('X-Obs', `a${ch}b`),
        `expected obs-text 0x${code.toString(16)} to pass`
      ).not.toThrow();
    }
  });

  it('matches http-codec hasCtlChar(value, true) across all byte values 0x00..0xff', () => {
    for (let code = 0x00; code <= 0xff; code++) {
      const value = `a${String.fromCharCode(code)}b`;
      const isCtl = hasCtlChar(value, true);
      if (isCtl) {
        expect(() => assertHeaderSafe('X-Parity', value)).toThrow(HeaderValidationError);
      } else {
        expect(() => assertHeaderSafe('X-Parity', value)).not.toThrow();
      }
    }
  });
});
