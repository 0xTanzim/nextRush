import { createHash } from 'node:crypto';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sha256Bytes, sha256Hex } from '../sha256';

const HEX_RE = /^[0-9a-f]{64}$/;

function nodeSha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

function nodeSha256Bytes(input: Uint8Array): Uint8Array {
  return new Uint8Array(createHash('sha256').update(input).digest());
}

describe('sha256Hex matches FIPS 180-4 NIST vectors', () => {
  it('hashes the empty message', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('hashes "abc"', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('hashes the two-block "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq" message', () => {
    expect(
      sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')
    ).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  });
});

describe('sha256Hex handles padding block boundaries', () => {
  for (const len of [0, 1, 54, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129]) {
    it(`matches node:crypto for a ${len}-byte ASCII message`, () => {
      const input = 'x'.repeat(len);
      expect(sha256Hex(input)).toBe(nodeSha256Hex(input));
      expect(sha256Hex(input)).toMatch(HEX_RE);
    });
  }
});

describe('sha256Hex encodes UTF-8 before hashing', () => {
  const cases = [
    ['emoji', '🚀🔥🛡️'],
    ['Bengali', 'নেক্সটরাশ'],
    ['CJK', '日本語テスト'],
    ['combining diacritics', 'e\u0301a\u0308n\u0303'],
  ] as const;

  for (const [label, input] of cases) {
    it(`matches node:crypto for ${label}`, () => {
      expect(sha256Hex(input)).toBe(nodeSha256Hex(input));
      expect(sha256Hex(input)).toMatch(HEX_RE);
    });
  }
});

describe('sha256Bytes returns the raw 32-byte digest', () => {
  it('matches the node:crypto digest byte-for-byte for UTF-8 input', () => {
    const input = new TextEncoder().encode('abc');
    const digest = sha256Bytes(input);
    expect(digest).toBeInstanceOf(Uint8Array);
    expect(digest.length).toBe(32);
    expect(Array.from(digest)).toEqual(Array.from(nodeSha256Bytes(input)));
  });

  it('matches node:crypto across many blocks for a 1 MiB message', () => {
    const input = new Uint8Array(1024 * 1024);
    for (let i = 0; i < input.length; i++) {
      input[i] = i & 0xff;
    }
    expect(Array.from(sha256Bytes(input))).toEqual(Array.from(nodeSha256Bytes(input)));
  });

  it('renders the same digest as sha256Hex for the same message', () => {
    const input = new TextEncoder().encode('nextrush');
    const expected = Array.from(sha256Bytes(input), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('');
    expect(expected).toBe(nodeSha256Hex(input));
    expect(sha256Hex('nextrush')).toBe(expected);
  });
});

describe('sha256 differential properties against node:crypto', () => {
  it('hashes arbitrary UTF-8 strings identically', async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 1024 }), (input) => {
        expect(sha256Hex(input)).toBe(nodeSha256Hex(input));
      }),
      { seed: 600256, numRuns: 200 }
    );
  });

  it('hashes arbitrary byte arrays identically', async () => {
    await fc.assert(
      fc.property(fc.uint8Array({ maxLength: 1024 }), (input) => {
        expect(Array.from(sha256Bytes(input))).toEqual(Array.from(nodeSha256Bytes(input)));
      }),
      { seed: 600256, numRuns: 200 }
    );
  });
});
