import { describe, expect, it } from 'vitest';
import { normalizeIp } from '../utils/key-generator';

describe('IPv6 canonicalization in normalizeIp (NR-RT-018)', () => {
  it('canonicalizes equivalent IPv6 spellings to the same key', () => {
    expect(normalizeIp('2001:0db8:0000:0000:0000:0000:0000:0001')).toBe('2001:db8::1');
    expect(normalizeIp('2001:DB8:0:0::1')).toBe('2001:db8::1');
    expect(normalizeIp('0000:0000:0000:0000:0000:0000:0000:0001')).toBe('::1');
    expect(normalizeIp('0:0:0:0:0:0:0:0')).toBe('::');
    expect(normalizeIp('2001:0db8:85a3:0000:0000:8a2e:0370:7334')).toBe('2001:db8:85a3::8a2e:370:7334');
  });

  it('keeps IPv4-mapped IPv6 normalized to IPv4', () => {
    expect(normalizeIp('::ffff:192.0.2.128')).toBe('192.0.2.128');
    expect(normalizeIp('0:0:0:0:0:ffff:c000:0280')).toBe('192.0.2.128');
  });
});
