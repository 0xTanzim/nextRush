import { describe, expect, it } from 'vitest';
import { createApp } from '../index';
import { validateProxyTrust } from '../lifecycle';

describe('validateProxyTrust', () => {
  it('accepts false, positive safe integers, and valid IP/CIDR arrays', () => {
    expect(validateProxyTrust(false)).toBe(false);
    expect(validateProxyTrust(1)).toBe(1);
    expect(validateProxyTrust(3)).toBe(3);
    expect(validateProxyTrust(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);

    const validList = ['10.0.0.0/8', '192.168.1.1', '2001:db8::/32', '::1', '0.0.0.0/0', '::/0'];
    expect(validateProxyTrust(validList)).toEqual(validList);
  });

  it('rejects boolean true and non-positive or non-safe-integer numbers with INVALID_PROXY_TRUST', () => {
    for (const invalid of [
      true,
      0,
      -0,
      -1,
      -42,
      0.5,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      expect(() => validateProxyTrust(invalid as never)).toThrowError(
        expect.objectContaining({ code: 'INVALID_PROXY_TRUST' })
      );
      expect(() => createApp({ proxy: invalid as never })).toThrowError(
        expect.objectContaining({ code: 'INVALID_PROXY_TRUST' })
      );
    }
  });

  it('rejects empty arrays and invalid IP/CIDR entries with INVALID_PROXY_TRUST', () => {
    for (const invalid of [
      [],
      [''],
      ['   '],
      ['not-an-ip'],
      ['10.0.0.0/33'],
      ['10.0.0.0/-1'],
      ['10.0.0.0/08'],
      ['10.0.0.0/'],
      ['10.0.0.0/abc'],
      ['/24'],
      ['10.0.0.0 / 8'],
      ['2001:db8::/129'],
      ['2001:db8::/032'],
      ['fe80::1%eth0'],
      ['fe80::/10%eth0'],
      ['10.0.0.1', 'bad'],
      [123],
      [null],
    ]) {
      expect(() => validateProxyTrust(invalid as never)).toThrowError(
        expect.objectContaining({ code: 'INVALID_PROXY_TRUST' })
      );
      expect(() => createApp({ proxy: invalid as never })).toThrowError(
        expect.objectContaining({ code: 'INVALID_PROXY_TRUST' })
      );
    }
  });

  it('rejects non-boolean, non-number, non-array values with INVALID_PROXY_TRUST', () => {
    for (const invalid of ['10.0.0.1', null, {}, Symbol('proxy')]) {
      expect(() => validateProxyTrust(invalid as never)).toThrowError(
        expect.objectContaining({ code: 'INVALID_PROXY_TRUST' })
      );
    }
  });

  it('returns an immutable snapshot so mutating caller array cannot corrupt validated config', () => {
    const input = ['10.0.0.0/8'];
    const app = createApp({ proxy: input });
    input.push('0.0.0.0/0');
    expect(app.options.proxy).toEqual(['10.0.0.0/8']);
    expect(Object.isFrozen(app.options.proxy)).toBe(true);
  });
});
