import { describe, expect, it } from 'vitest';
import { resolveClientIp } from '../headers';

describe('Wave 4 property fuzz — spoofed X-Forwarded-For & CIDR peer trust', () => {
  it('never trusts forged XFF headers from untrusted peers and respects CIDR chains', () => {
    const trustedCidrs = ['10.0.0.0/8', '172.16.0.0/12', 'fc00::/7'];
    let seed = 0xdeadbeef;
    const nextByte = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed >>> 24) & 0xff;
    };

    for (let i = 0; i < 500; i++) {
      // Non-RFC1918 untrusted peers (e.g. 198.51.100.x, 203.0.113.x)
      const untrustedPeer = i % 2 === 0 ? `198.51.100.${(nextByte() % 250) + 1}` : `203.0.113.${(nextByte() % 250) + 1}`;
      const forgedXff = `1.2.3.4, 10.1.2.3, ${untrustedPeer}`;
      const ip = resolveClientIp(
        (name) => (name === 'x-forwarded-for' ? forgedXff : name === 'x-real-ip' ? '127.0.0.1' : undefined),
        { trust: trustedCidrs, directIp: untrustedPeer }
      );
      expect(ip).toBe(untrustedPeer);

      // Trusted CIDR peer walking right-to-left stops at first untrusted hop (ignoring leftmost spoof)
      const clientIp = `198.51.100.${(nextByte() % 250) + 1}`;
      const proxyIp = `10.${nextByte()}.${nextByte()}.${(nextByte() % 250) + 1}`;
      const spoofAndReal = `9.9.9.9, ${clientIp}, ${proxyIp}`;
      const resolved = resolveClientIp(
        (name) => (name === 'x-forwarded-for' ? spoofAndReal : undefined),
        { trust: trustedCidrs, directIp: '10.0.0.1' }
      );
      expect(resolved).toBe(clientIp);
    }
  });
});
