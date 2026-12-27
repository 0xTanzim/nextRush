import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { serializeCookie } from '../serializer.js';

const SEED = 0x434f4f4b;
const TOKEN = fc.stringMatching(/^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,24}$/);

describe('serializeCookie invariants', () => {
  it('emits name=value with Path/SameSite/HttpOnly defaults for safe tokens', async () => {
    await fc.assert(
      fc.property(TOKEN, fc.string({ minLength: 0, maxLength: 32 }), (name, value) => {
        let bad = false;
        for (let i = 0; i < value.length; i++) {
          const c = value.charCodeAt(i);
          if (c === 59 || c <= 0x1f || c === 0x7f) {
            bad = true;
            break;
          }
        }
        fc.pre(!bad);
        const out = serializeCookie(name, value, { secure: false });
        expect(out.startsWith(`${name}=`)).toBe(true);
        expect(out.includes('; Path=/')).toBe(true);
        expect(out.includes('; SameSite=Lax')).toBe(true);
        expect(out.includes('; HttpOnly')).toBe(true);
        expect(out.includes('\n')).toBe(false);
        expect(out.includes('\r')).toBe(false);
      }),
      { seed: SEED, numRuns: 100 }
    );
  });

  it('rejects cookie names containing CTL characters or separators', () => {
    expect(() => serializeCookie('bad;name', 'x')).toThrow(/Invalid cookie name/);
    expect(() => serializeCookie('bad\nname', 'x')).toThrow(/Invalid cookie name/);
  });
});
