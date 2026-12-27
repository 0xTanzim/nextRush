import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { UniversalWebContext } from '../universal-context.js';
import { resolveClientIp } from '../headers.js';
import {
  isTrustedPeer,
  isValidClientIp,
  resolveByHopCount,
  resolveByPeerList,
} from '../proxy-trust.js';

const lookup = (headers: Record<string, string>) => (name: string) => headers[name];

const ipv4Arb = fc
  .tuple(
    fc.integer({ min: 192, max: 203 }),
    fc.integer({ min: 0, max: 255 }),
    fc.integer({ min: 0, max: 255 }),
    fc.integer({ min: 1, max: 254 })
  )
  .map(([a, b, c, d]) => `${a}.${b}.${c}.${d}`);

const trustedIpv4Arb = fc
  .tuple(
    fc.integer({ min: 0, max: 255 }),
    fc.integer({ min: 0, max: 255 }),
    fc.integer({ min: 1, max: 254 })
  )
  .map(([b, c, d]) => `10.${b}.${c}.${d}`);

const untrustedIpv4Arb = fc
  .tuple(fc.integer({ min: 1, max: 254 }))
  .map(([d]) => `203.0.113.${d}`);

const attackerLeftArb = fc
  .tuple(fc.integer({ min: 1, max: 254 }))
  .map(([d]) => `198.51.100.${d}`);

const malformedHopArb = fc.constantFrom(
  '',
  '   ',
  'not-an-ip',
  '999.999.999.999',
  '1.2.3',
  'fe80::1%eth0',
  'fe80::1%25eth0',
  '[2001:db8::1]:8080',
  'evil"header',
  '<script>alert(1)</script>'
);

describe('proxy-trust fail-closed XFF traversal', () => {
  it('resolveByHopCount fails closed when encountering a malformed hop instead of skipping left', () => {
    expect(resolveByHopCount('203.0.113.9, not-an-ip, 10.0.0.5', 2)).toBeUndefined();
    expect(resolveByHopCount('203.0.113.9, not-an-ip, 10.0.0.5', 3)).toBeUndefined();
    expect(resolveByHopCount('203.0.113.9, , 10.0.0.5', 2)).toBeUndefined();
    expect(resolveByHopCount('203.0.113.9, ', 1)).toBeUndefined();
    expect(resolveByHopCount('203.0.113.9, not-an-ip', 1)).toBeUndefined();
  });

  it('resolveByHopCount returns undefined for non-positive or non-integer hop counts', () => {
    expect(resolveByHopCount('203.0.113.9', 0)).toBeUndefined();
    expect(resolveByHopCount('203.0.113.9', -1)).toBeUndefined();
    expect(resolveByHopCount('203.0.113.9', 1.5)).toBeUndefined();
    expect(resolveByHopCount('203.0.113.9', Number.NaN)).toBeUndefined();
    expect(resolveByHopCount('203.0.113.9', Number.POSITIVE_INFINITY)).toBeUndefined();
  });

  it('resolveByHopCount stops at the target hop without rejecting attacker garbage further left', () => {
    expect(resolveByHopCount('not-an-ip, 198.51.100.7, 10.0.0.5', 1)).toBe('10.0.0.5');
    expect(resolveByHopCount('not-an-ip, 198.51.100.7, 10.0.0.5', 2)).toBe('198.51.100.7');
  });

  it('resolveByPeerList fails closed when encountering a malformed or empty hop instead of skipping left', () => {
    const trusted = ['10.0.0.0/8'];
    expect(resolveByPeerList('203.0.113.9, not-an-ip, 10.0.0.5', trusted, '10.0.0.5')).toBeUndefined();
    expect(resolveByPeerList('203.0.113.9, , 10.0.0.5', trusted, '10.0.0.5')).toBeUndefined();
    expect(resolveByPeerList('203.0.113.9, , 10.0.0.5', trusted, '10.0.0.1')).toBeUndefined();
    expect(resolveByPeerList('203.0.113.9, ', trusted, '10.0.0.5')).toBeUndefined();
    expect(resolveByPeerList('203.0.113.9, fe80::1%eth0, 10.0.0.5', trusted, '10.0.0.5')).toBeUndefined();
  });

  it('resolveByPeerList never inspects malformed input to the left of the first valid untrusted hop', () => {
    const trusted = ['10.0.0.0/8'];
    expect(resolveByPeerList('not-an-ip, 203.0.113.9, 10.0.0.5', trusted, '10.0.0.5')).toBe(
      '203.0.113.9'
    );
  });

  it('resolveClientIp falls back to directIp when numeric trust hits a malformed or empty hop', () => {
    const ip = resolveClientIp(
      lookup({ 'x-forwarded-for': '203.0.113.9, not-an-ip, 10.0.0.5', 'x-real-ip': '192.0.2.1' }),
      { trust: 2, directIp: '10.0.0.5', peerIp: '10.0.0.5' }
    );
    expect(ip).toBe('10.0.0.5');

    const ipEmpty = resolveClientIp(
      lookup({ 'x-forwarded-for': '203.0.113.9, , 10.0.0.5', 'x-real-ip': '192.0.2.1' }),
      { trust: 2, directIp: '10.0.0.5', peerIp: '10.0.0.5' }
    );
    expect(ipEmpty).toBe('10.0.0.5');
  });

  it('does not fall through from a non-empty unresolvable XFF chain to x-real-ip under CIDR trust', () => {
    expect(
      resolveClientIp(
        lookup({ 'x-forwarded-for': '203.0.113.9, not-an-ip, 10.0.0.5', 'x-real-ip': '192.0.2.1' }),
        { trust: ['10.0.0.0/8'], directIp: '10.0.0.5', peerIp: '10.0.0.5' }
      )
    ).toBe('10.0.0.5');
    expect(
      resolveClientIp(
        lookup({ 'x-forwarded-for': '10.0.0.5', 'x-real-ip': '192.0.2.1' }),
        { trust: ['10.0.0.0/8'], directIp: '10.0.0.5', peerIp: '10.0.0.5' }
      )
    ).toBe('10.0.0.5');
  });

  it('property: malformed or empty hop never allows resolveByHopCount to return attacker leftmost IP', async () => {
    await fc.assert(
      fc.property(
        attackerLeftArb,
        malformedHopArb,
        fc.array(trustedIpv4Arb, { minLength: 0, maxLength: 4 }),
        fc.integer({ min: 1, max: 3 }),
        (attacker, badHop, rightHops, extra) => {
          const chain = [attacker, badHop, ...rightHops].join(', ');
          const hopCount = rightHops.length + extra;
          expect(resolveByHopCount(chain, hopCount)).toBeUndefined();
        }
      ),
      { seed: 0x5f3759df, numRuns: 300 }
    );
  });

  it('property: malformed or empty hop never allows resolveByPeerList to return attacker leftmost IP', async () => {
    const trusted = ['10.0.0.0/8'];
    await fc.assert(
      fc.property(
        attackerLeftArb,
        malformedHopArb,
        fc.array(trustedIpv4Arb, { minLength: 0, maxLength: 4 }),
        (attacker, badHop, trustedHops) => {
          const chain = [attacker, badHop, ...trustedHops].join(', ');
          expect(resolveByPeerList(chain, trusted, '10.0.0.1')).toBeUndefined();
        }
      ),
      { seed: 0x5f3759df, numRuns: 300 }
    );
  });

  it('property: valid chains still resolve the exact expected client IP for both strategies', async () => {
    const trusted = ['10.0.0.0/8'];
    await fc.assert(
      fc.property(
        attackerLeftArb,
        untrustedIpv4Arb,
        fc.array(trustedIpv4Arb, { minLength: 0, maxLength: 4 }),
        (attacker, client, proxies) => {
          const chain = [attacker, client, ...proxies].join(', ');
          expect(resolveByHopCount(chain, proxies.length + 1)).toBe(client);
          expect(resolveByPeerList(chain, trusted, '10.0.0.1')).toBe(client);
        }
      ),
      { seed: 0x1337c0de, numRuns: 200 }
    );
  });
});

describe('IPv6 zone suffix rejection', () => {
  it('isValidClientIp rejects IPv6 literals with %zone suffixes', () => {
    expect(isValidClientIp('fe80::1%a')).toBeUndefined();
    expect(isValidClientIp('fe80::1%b')).toBeUndefined();
    expect(isValidClientIp('fe80::1%eth0')).toBeUndefined();
    expect(isValidClientIp('fe80::1%25eth0')).toBeUndefined();
    expect(isValidClientIp('[fe80::1%eth0]')).toBeUndefined();
    expect(isValidClientIp('::1%lo0')).toBeUndefined();
    expect(isValidClientIp('fe80::1')).toBe('fe80::1');
  });

  it('isTrustedPeer rejects zoned IPv6 inputs so CIDR matching does not diverge from isValidClientIp', () => {
    expect(isTrustedPeer('fe80::1%a', ['fe80::/10'])).toBe(false);
    expect(isTrustedPeer('fe80::1%b', ['fe80::/10'])).toBe(false);
    expect(isTrustedPeer('fe80::1', ['fe80::/10'])).toBe(true);
    expect(isTrustedPeer('fe80::1', ['fe80::1%eth0'])).toBe(false);
  });

  it('resolveClientIp rejects zoned IPv6 across peerIp, cf-connecting-ip, x-forwarded-for, and x-real-ip', () => {
    expect(
      resolveClientIp(lookup({ 'x-forwarded-for': '203.0.113.5' }), {
        trust: ['fe80::/10'],
        directIp: 'fe80::1%a',
        peerIp: 'fe80::1%a',
      })
    ).toBe('fe80::1%a');

    expect(
      resolveClientIp(
        lookup({ 'cf-connecting-ip': 'fe80::1%a', 'x-forwarded-for': '203.0.113.5' }),
        { trust: 1, directIp: '10.0.0.1', cloudflare: true }
      )
    ).toBe('203.0.113.5');

    expect(
      resolveClientIp(lookup({ 'x-forwarded-for': 'fe80::1%a' }), {
        trust: 1,
        directIp: '10.0.0.1',
      })
    ).toBe('10.0.0.1');

    expect(
      resolveClientIp(lookup({ 'x-real-ip': 'fe80::1%b' }), {
        trust: ['10.0.0.0/8'],
        directIp: '10.0.0.1',
        peerIp: '10.0.0.1',
      })
    ).toBe('10.0.0.1');
  });
});

describe('UniversalWebContext platform IP provenance', () => {
  it('uses cf-connecting-ip only when the platform is Cloudflare Workers', () => {
    const request = new Request('https://example.test/', {
      headers: { 'cf-connecting-ip': '203.0.113.7' },
    });
    const executionContext = { waitUntil: () => undefined };

    const cloudflare = new UniversalWebContext(request, undefined, executionContext, {
      proxy: 1,
      platform: 'cloudflare-workers',
    });
    const vercel = new UniversalWebContext(request, undefined, executionContext, {
      proxy: 1,
      platform: 'vercel-edge',
    });

    expect(cloudflare.ip).toBe('203.0.113.7');
    expect(vercel.ip).toBe('');
  });
});

describe('IPv6 peer compilation', () => {
  it('matches bare IPv6 peers canonically and parses IPv4-mapped IPv6 CIDRs', () => {
    expect(isTrustedPeer('2001:db8::1', ['2001:DB8::1'])).toBe(true);
    expect(isTrustedPeer('::ffff:10.0.0.1', ['::ffff:10.0.0.0/104'])).toBe(true);
    expect(isTrustedPeer('::ffff:0a00:0001', ['::ffff:10.0.0.0/104'])).toBe(true);
    expect(isTrustedPeer('::ffff:10.0.0.1', ['::ffff:0a00:0000/104'])).toBe(true);
    expect(isTrustedPeer('::ffff:10.0.1.1', ['::ffff:10.0.0.0/120'])).toBe(false);
  });
});

describe('COMPILED_PEER_CACHE mutation safety', () => {
  it('reflects push, replacement, splice, pop, and truncation mutations immediately', () => {
    const peers = ['10.0.0.0/8'];
    expect(isTrustedPeer('10.0.0.5', peers)).toBe(true);
    expect(isTrustedPeer('192.168.1.5', peers)).toBe(false);

    peers.push('192.168.0.0/16');
    expect(isTrustedPeer('192.168.1.5', peers)).toBe(true);
    expect(resolveByPeerList('203.0.113.9, 192.168.1.5', peers, '192.168.1.5')).toBe('203.0.113.9');

    peers[0] = '172.16.0.0/12';
    expect(isTrustedPeer('10.0.0.5', peers)).toBe(false);
    expect(isTrustedPeer('172.16.5.5', peers)).toBe(true);

    peers.pop();
    expect(isTrustedPeer('192.168.1.5', peers)).toBe(false);

    peers.length = 0;
    expect(isTrustedPeer('172.16.5.5', peers)).toBe(false);
  });

  it('does not fall back to exact string matching for invalid CIDR entries', () => {
    expect(isTrustedPeer('10.0.0.0', ['10.0.0.0/999'])).toBe(false);
    expect(isTrustedPeer('10.0.0.0', ['10.0.0.0/abc'])).toBe(false);
  });

  it('property: mutated trustedPeers always matches a fresh copy', async () => {
    const candidates = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '2001:db8::/32'];
    await fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.record({ op: fc.constant('push' as const), val: fc.constantFrom(...candidates) }),
            fc.record({ op: fc.constant('pop' as const) }),
            fc.record({
              op: fc.constant('set0' as const),
              val: fc.constantFrom(...candidates),
            }),
            fc.record({ op: fc.constant('clear' as const) })
          ),
          { minLength: 1, maxLength: 12 }
        ),
        ipv4Arb,
        (ops, probeIp) => {
          const peers: string[] = ['10.0.0.0/8'];
          expect(isTrustedPeer(probeIp, peers)).toBe(isTrustedPeer(probeIp, peers.slice()));
          for (const op of ops) {
            if (op.op === 'push') peers.push(op.val);
            else if (op.op === 'pop') peers.pop();
            else if (op.op === 'set0' && peers.length > 0) peers[0] = op.val;
            else if (op.op === 'clear') peers.length = 0;
            expect(isTrustedPeer('10.0.0.1', peers)).toBe(isTrustedPeer('10.0.0.1', peers.slice()));
            expect(isTrustedPeer('172.16.0.1', peers)).toBe(
              isTrustedPeer('172.16.0.1', peers.slice())
            );
            expect(isTrustedPeer('192.168.0.1', peers)).toBe(
              isTrustedPeer('192.168.0.1', peers.slice())
            );
          }
        }
      ),
      { seed: 0xc0ffee42, numRuns: 100 }
    );
  });
});
