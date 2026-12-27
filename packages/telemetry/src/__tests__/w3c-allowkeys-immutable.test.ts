import { describe, expect, it } from 'vitest';
import { parseBaggage, serializeBaggage } from '../core/w3c-codec';

describe('w3c-codec allowKeys cache safety under in-place mutation', () => {
  it('recomputes parseBaggage allowlist when caller mutates allowKeys in place', () => {
    const allowKeys = ['tenant'];
    const policy = { acceptInbound: true, allowKeys };

    const first = parseBaggage('tenant=acme,user=alice,extra=1', policy);
    expect([...first!.entries()]).toEqual([['tenant', 'acme']]);

    allowKeys.push('user');
    const afterPush = parseBaggage('tenant=acme,user=alice,extra=1', policy);
    expect([...afterPush!.entries()]).toEqual([
      ['tenant', 'acme'],
      ['user', 'alice'],
    ]);

    allowKeys[0] = 'extra';
    const afterReplace = parseBaggage('tenant=acme,user=alice,extra=1', policy);
    expect([...afterReplace!.entries()]).toEqual([
      ['user', 'alice'],
      ['extra', '1'],
    ]);

    allowKeys.pop();
    const afterPop = parseBaggage('tenant=acme,user=alice,extra=1', policy);
    expect([...afterPop!.entries()]).toEqual([['extra', '1']]);
  });

  it('recomputes serializeBaggage allowlist when caller mutates allowKeys in place', () => {
    const allowKeys = ['a'];
    const baggage = new Map([
      ['a', '1'],
      ['b', '2'],
      ['a,b', '3'],
    ]);

    expect(serializeBaggage(baggage, allowKeys)).toBe('a=1');

    allowKeys[0] = 'a,b';
    expect(serializeBaggage(baggage, allowKeys)).toBe('a%2Cb=3');

    allowKeys.splice(0, 1, 'a', 'b');
    expect(serializeBaggage(baggage, allowKeys)).toBe('a=1,b=2');
  });
});
