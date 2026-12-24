import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { getClientIp, resolveClientIp } from '../headers.js';

const lookup = (headers: Record<string, string>) => (name: string) => headers[name];

const small = fc.integer({ min: 1, max: 250 });

const ipIn = (prefix: string) => small.map((host) => `${prefix}.${host}`);

const forwardedEntry = ipIn('192.0.2');
const clientHeaderIp = ipIn('203.0.113');
const directIpArb = ipIn('198.51.100');

const DIRECT_IP = '198.51.100.200';

describe('resolveClientIp — numeric trust is terminal when the chain is unresolvable', () => {
  it('ignores a client-authored x-real-ip when no x-forwarded-for is present', () => {
    const ip = resolveClientIp(lookup({ 'x-real-ip': '203.0.113.250' }), {
      trust: 1,
      directIp: DIRECT_IP,
      peerIp: DIRECT_IP,
    });
    expect(ip).toBe(DIRECT_IP);
  });

  it('ignores x-real-ip when the forwarded chain is shorter than the trusted hop count', () => {
    const ip = resolveClientIp(
      lookup({ 'x-forwarded-for': '192.0.2.77', 'x-real-ip': '203.0.113.250' }),
      { trust: 2, directIp: DIRECT_IP, peerIp: DIRECT_IP }
    );
    expect(ip).toBe(DIRECT_IP);
  });

  it('ignores x-real-ip when no entry at or beyond the trusted hop is a valid address', () => {
    const ip = resolveClientIp(
      lookup({ 'x-forwarded-for': 'not-an-ip, also-not-an-ip', 'x-real-ip': '203.0.113.250' }),
      { trust: 1, directIp: DIRECT_IP, peerIp: DIRECT_IP }
    );
    expect(ip).toBe(DIRECT_IP);
  });

  it('still resolves the trusted hop when the chain is long enough', () => {
    const ip = resolveClientIp(
      lookup({ 'x-forwarded-for': '192.0.2.9, 192.0.2.77', 'x-real-ip': '203.0.113.250' }),
      { trust: 1, directIp: DIRECT_IP, peerIp: DIRECT_IP }
    );
    expect(ip).toBe('192.0.2.77');
  });

  it('keeps cf-connecting-ip ahead of the chain under a hop count', () => {
    const ip = resolveClientIp(
      lookup({ 'cf-connecting-ip': '203.0.113.3', 'x-real-ip': '203.0.113.250' }),
      { trust: 1, directIp: DIRECT_IP, peerIp: DIRECT_IP, cloudflare: true }
    );
    expect(ip).toBe('203.0.113.3');
  });

  it('falls back to directIp for an unresolvable chain even when cloudflare is enabled', () => {
    const ip = resolveClientIp(
      lookup({ 'x-forwarded-for': '192.0.2.77', 'x-real-ip': '203.0.113.250' }),
      { trust: 3, directIp: DIRECT_IP, peerIp: DIRECT_IP, cloudflare: true }
    );
    expect(ip).toBe(DIRECT_IP);
  });
});

describe('resolveClientIp — peer-list trust keeps its authenticated x-real-ip fallback', () => {
  it('consults x-real-ip when a trusted peer sends no forwarded chain', () => {
    const ip = resolveClientIp(lookup({ 'x-real-ip': '192.0.2.9' }), {
      trust: ['10.0.0.0/8'],
      directIp: '10.0.0.1',
      peerIp: '10.0.0.1',
    });
    expect(ip).toBe('192.0.2.9');
  });

  it('fails closed to directIp when a trusted peer sends a non-empty unusable x-forwarded-for chain', () => {
    const ip = resolveClientIp(
      lookup({ 'x-forwarded-for': 'evil"header', 'x-real-ip': '192.0.2.9' }),
      { trust: ['10.0.0.0/8'], directIp: '10.0.0.1', peerIp: '10.0.0.1' }
    );
    expect(ip).toBe('10.0.0.1');
  });

  it('ignores x-real-ip from a peer outside the trusted list', () => {
    const ip = resolveClientIp(lookup({ 'x-real-ip': '192.0.2.9' }), {
      trust: ['10.0.0.0/8'],
      directIp: DIRECT_IP,
      peerIp: DIRECT_IP,
    });
    expect(ip).toBe(DIRECT_IP);
  });

  it('returns directIp when trust is false regardless of either header', () => {
    const ip = resolveClientIp(
      lookup({ 'x-forwarded-for': '192.0.2.77', 'x-real-ip': '203.0.113.250' }),
      { trust: false, directIp: DIRECT_IP }
    );
    expect(ip).toBe(DIRECT_IP);
  });
});

describe('resolveClientIp — hop-count trust never yields a client-authored header', () => {
  it('returns directIp for any chain shorter than the hop count, whatever x-real-ip says', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }),
        fc.array(forwardedEntry, { minLength: 0, maxLength: 4 }),
        clientHeaderIp,
        directIpArb,
        (trust, entries, xRealIp, directIp) => {
          const chain = entries.slice(0, trust - 1);
          const headers: Record<string, string> = { 'x-real-ip': xRealIp };
          if (chain.length > 0) headers['x-forwarded-for'] = chain.join(', ');
          const ip = resolveClientIp(lookup(headers), { trust, directIp, peerIp: directIp });
          expect(ip).toBe(directIp);
        }
      ),
      { numRuns: 400 }
    );
  });

  it('returns directIp for any chain whose entries are unparseable, whatever x-real-ip says', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }),
        fc.array(fc.stringMatching(/^[a-z]{3,8}$/), { minLength: 1, maxLength: 5 }),
        clientHeaderIp,
        directIpArb,
        (trust, parts, xRealIp, directIp) => {
          const ip = resolveClientIp(
            lookup({ 'x-forwarded-for': parts.join(', '), 'x-real-ip': xRealIp }),
            { trust, directIp, peerIp: directIp }
          );
          expect(ip).toBe(directIp);
        }
      ),
      { numRuns: 400 }
    );
  });

  it('resolves the exact hop when the chain reaches it, never a client header', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 4 }),
        fc.array(forwardedEntry, { minLength: 3, maxLength: 3 }),
        forwardedEntry,
        clientHeaderIp,
        directIpArb,
        (trust, padding, clientEntry, xRealIp, directIp) => {
          const entries = [clientEntry, ...padding.slice(0, trust - 1)];
          const ip = resolveClientIp(
            lookup({ 'x-forwarded-for': entries.join(', '), 'x-real-ip': xRealIp }),
            { trust, directIp, peerIp: directIp }
          );
          expect(ip).toBe(clientEntry);
        }
      ),
      { numRuns: 300 }
    );
  });
});

describe('getClientIp — hop-count trust on the web request path', () => {
  it('returns the direct address instead of a client-authored x-real-ip', () => {
    const request = new Request('http://x/', {
      headers: { 'x-forwarded-for': '192.0.2.77', 'x-real-ip': '203.0.113.250' },
    });
    expect(getClientIp(request, '10.0.0.1', 2)).toBe('10.0.0.1');
  });
});
