import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { tenantKey } from '../index.js';
import { INVALID_ID, thrown } from './_helpers.js';

function decode(framed: string): [string, string, string] {
  expect(framed.startsWith('t:')).toBe(true);
  let rest = framed.slice(2);
  const take = (): string => {
    const colon = rest.indexOf(':');
    const len = Number(rest.slice(0, colon));
    const part = rest.slice(colon + 1, colon + 1 + len);
    expect(rest[colon + 1 + len]).toBe(':');
    rest = rest.slice(colon + 2 + len);
    return part;
  };
  const id = take();
  const ns = take();
  return [id, ns, rest];
}

const part = fc.stringMatching(/^[ab:1-3]{1,6}$/);

describe('tenantKey', () => {
  it('frames tenantId and namespace by length', () => {
    expect(tenantKey('t_123', 'services', 'list')).toBe('t:5:t_123:8:services:list');
    expect(tenantKey('a', 'rl', '2001:db8::1')).toBe('t:1:a:2:rl:2001:db8::1');
    expect(tenantKey('a', 'files', 'dir/report 1.pdf')).toBe('t:1:a:5:files:dir/report 1.pdf');
  });

  it('property: every framed key decodes back to its exact parts', () => {
    void fc.assert(
      fc.property(part, part, part, (id, ns, key) => {
        expect(decode(tenantKey(id, ns, key))).toEqual([id, ns, key]);
      }),
      { seed: 42, numRuns: 300 }
    );
  });

  it('property: shifting a boundary inside shared text never collides', () => {
    void fc.assert(
      fc.property(fc.stringMatching(/^[ab:]{3,10}$/), fc.nat(), fc.nat(), (text, i, j) => {
        const cut1 = 1 + (i % (text.length - 1));
        const cut2 = 1 + ((cut1 + (j % (text.length - 2))) % (text.length - 1));
        expect(tenantKey(text.slice(0, cut1), text.slice(cut1), 'k')).not.toBe(
          tenantKey(text.slice(0, cut2), text.slice(cut2), 'k')
        );
        expect(tenantKey('t', text.slice(0, cut1), text.slice(cut1))).not.toBe(
          tenantKey('t', text.slice(0, cut2), text.slice(cut2))
        );
      }),
      { seed: 43, numRuns: 200 }
    );
  });

  it('property: rejects control characters and lone surrogates in every position', () => {
    const bad = fc
      .oneof(
        fc.integer({ min: 0, max: 0x1f }),
        fc.integer({ min: 0x7f, max: 0x9f }),
        fc.integer({ min: 0xd800, max: 0xdfff })
      )
      .map((c) => `a${String.fromCharCode(c)}b`);
    void fc.assert(
      fc.property(bad, (value) => {
        expect(thrown(() => tenantKey(value, 'ns', 'k'))).toMatchObject(INVALID_ID);
        expect(thrown(() => tenantKey('t', value, 'k'))).toMatchObject(INVALID_ID);
        expect(thrown(() => tenantKey('t', 'ns', value))).toMatchObject(INVALID_ID);
      }),
      { seed: 44, numRuns: 100 }
    );
  });

  it.each(['', '__proto__', 'constructor', 'prototype', 7 as unknown as string])('rejects part %j', (value) => {
    expect(thrown(() => tenantKey(value, 'ns', 'k'))).toMatchObject(INVALID_ID);
    expect(thrown(() => tenantKey('t', value, 'k'))).toMatchObject(INVALID_ID);
    expect(thrown(() => tenantKey('t', 'ns', value))).toMatchObject(INVALID_ID);
  });

  it('rejects glob characters in tenantId and namespace but accepts paired surrogates in keys', () => {
    expect(thrown(() => tenantKey('t*', 'ns', 'k'))).toMatchObject(INVALID_ID);
    expect(thrown(() => tenantKey('t', 'n?', 'k'))).toMatchObject(INVALID_ID);
    expect(tenantKey('t', 'ns', '\u{1F600}')).toBe('t:1:t:2:ns:\u{1F600}');
  });
});
