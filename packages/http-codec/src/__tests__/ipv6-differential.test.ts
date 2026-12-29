import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseIpv4Int, parseIpv6Groups } from '../net.js';

const HEX4_RE = /^[\da-fA-F]{1,4}$/;

function referenceParseIpv6Groups(ip: string): number[] | undefined {
  let clean = ip.startsWith('[') && ip.endsWith(']') ? ip.slice(1, -1) : ip;
  const zoneIdx = clean.indexOf('%');
  if (zoneIdx !== -1) clean = clean.slice(0, zoneIdx);
  const halves = clean.split('::');
  if (halves.length > 2) return undefined;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 ? (halves[1] ? halves[1].split(':') : []) : undefined;
  const parts = tail ? head.concat(tail) : clean.split(':');
  const last = parts[parts.length - 1];
  const hasDot = last?.includes('.') ?? false;
  const v4 = hasDot ? parseIpv4Int(last!) : undefined;
  if (hasDot && v4 === undefined) return undefined;
  if (tail && v4 !== undefined && head.length > 0 && tail.length === 0) return undefined;
  const slots = parts.length + (v4 !== undefined ? 1 : 0);
  if (tail ? slots > 7 : slots !== 8) return undefined;
  const out: number[] = [];
  const pushPart = (p: string, isLast: boolean): boolean => {
    if (isLast && v4 !== undefined) {
      out.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      return true;
    }
    if (!HEX4_RE.test(p)) return false;
    out.push(Number.parseInt(p, 16));
    return true;
  };
  for (let i = 0; i < head.length; i++) {
    if (!pushPart(head[i]!, !tail && i === head.length - 1)) return undefined;
  }
  if (tail) {
    for (let k = 8 - slots; k > 0; k--) out.push(0);
    for (let i = 0; i < tail.length; i++) {
      if (!pushPart(tail[i]!, i === tail.length - 1)) return undefined;
    }
  }
  return out.length === 8 ? out : undefined;
}

describe('parseIpv6Groups single-pass differential parity', () => {
  const edgeCases = [
    '::',
    '::1',
    '1::',
    '2001:db8::1',
    '[2001:DB8::1]',
    'fe80::1%eth0',
    '[fe80::1%en0]',
    '0:0:0:0:0:0:0:1',
    '2001:0db8:85a3:0000:0000:8a2e:0370:7334',
    '::ffff:192.0.2.1',
    '::ffff:0:192.0.2.1',
    '64:ff9b::192.0.2.128',
    '0:0:0:0:0:ffff:127.0.0.1',
    '1:2:3:4:5:6:1.2.3.4',
    '',
    ':',
    ':::',
    '1::2::3',
    '1:2:3:4:5:6:7',
    '1:2:3:4:5:6:7:8:9',
    '12345::1',
    '1::g',
    '1::1.2.3.4:5',
    '1.2.3.4::',
    '1:2::1.2.3.4:',
    '1::2:',
    ':1::2',
    '1:::',
    ':::1',
    '1:2:3:4:5:6:7:8:',
    ':1:2:3:4:5:6:7:8',
    'fe80::1%',
    '[::1',
    '::1]',
    '1:2:3:4:5:6:7:01.2.3.4',
    '1:2:3:4:5:6:7:256.2.3.4',
    '1:2:3:4:5:6:7:999.2.3.4',
    '0000:0000:0000:0000:0000:0000:0000:0000',
  ];

  it.each(edgeCases)('matches reference oracle for edge case %j', (input) => {
    expect(parseIpv6Groups(input)).toEqual(referenceParseIpv6Groups(input));
  });

  it('matches reference oracle across random IPv6-like inputs', async () => {
    const token = fc.oneof(
      fc.stringMatching(/^[0-9a-fA-F]{0,5}$/),
      fc.tuple(
        fc.integer({ min: 0, max: 260 }),
        fc.integer({ min: 0, max: 260 }),
        fc.integer({ min: 0, max: 260 }),
        fc.integer({ min: 0, max: 260 })
      ).map((a) => a.join('.')),
      fc.constant(''),
      fc.constant('g')
    );
    const arb = fc
      .tuple(
        fc.boolean(),
        fc.array(token, { minLength: 0, maxLength: 9 }),
        fc.constantFrom(':', '::', ':::'),
        fc.integer({ min: 0, max: 9 }),
        fc.constantFrom('', '%eth0', '%en1')
      )
      .map(([bracket, parts, sep, sepAt, zone]) => {
        const joined = parts
          .map((p, i) => (i === 0 ? p : (i === sepAt ? sep : ':') + p))
          .join('');
        const withZone = joined + zone;
        return bracket ? `[${withZone}]` : withZone;
      });

    await fc.assert(
      fc.property(arb, (input) => {
        expect(parseIpv6Groups(input)).toEqual(referenceParseIpv6Groups(input));
      }),
      { numRuns: 1000, seed: 42 }
    );
  });
});
