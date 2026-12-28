import { getCachedDecoder } from '@nextrush/http-codec/text';
import { describe, expect, it } from 'vitest';
import { bufferToString } from '../utils/buffer.js';

const NON_UTF8_LABELS = [
  'windows-1252',
  'windows-1251',
  'windows-874',
  'shift_jis',
  'euc-kr',
  'gbk',
  'big5',
  'utf-16be',
  'iso-8859-2',
  'iso-8859-3',
  'iso-8859-4',
  'iso-8859-5',
  'iso-8859-6',
  'iso-8859-7',
  'iso-8859-8',
  'iso-8859-15',
  'koi8-r',
  'koi8-u',
  'macintosh',
  'x-mac-cyrillic',
] as const;

function countingDecoders() {
  const RealTextDecoder = globalThis.TextDecoder;
  let constructions = 0;
  class CountingTextDecoder extends RealTextDecoder {
    constructor(...args: ConstructorParameters<typeof RealTextDecoder>) {
      super(...args);
      constructions += 1;
    }
  }
  const install = () => {
    globalThis.TextDecoder = CountingTextDecoder as unknown as typeof TextDecoder;
    constructions = 0;
  };
  const restore = () => {
    globalThis.TextDecoder = RealTextDecoder;
  };
  return { install, restore, count: () => constructions };
}

describe('charset decoder reuse', () => {
  it('constructs one TextDecoder per non-UTF-8 encoding across alternating requests', () => {
    const counter = countingDecoders();
    const latin1 = new Uint8Array([0x63, 0x61, 0x66, 0xe9]);
    const utf16 = new Uint8Array([0x68, 0x00, 0x69, 0x00]);
    counter.install();
    try {
      for (let i = 0; i < 50; i++) {
        expect(bufferToString(latin1, 'latin1')).toBe('café');
        expect(bufferToString(utf16, 'utf-16le')).toBe('hi');
      }
    } finally {
      counter.restore();
    }
    expect(counter.count()).toBe(2);
  });

  it('decodes UTF-8 through the module-level singleton instead of building a decoder', () => {
    const counter = countingDecoders();
    const bytes = new Uint8Array([0x72, 0x6f, 0x63, 0x6b, 0x65, 0x74]);
    expect(bufferToString(bytes, 'utf-8')).toBe('rocket');
    counter.install();
    try {
      for (let i = 0; i < 5; i++) {
        expect(bufferToString(bytes, 'utf-8')).toBe('rocket');
      }
    } finally {
      counter.restore();
    }
    expect(counter.count()).toBe(0);
  });

  it('bounds the decoder cache at sixteen entries and evicts the oldest label', () => {
    const counter = countingDecoders();
    counter.install();
    try {
      const first = getCachedDecoder(NON_UTF8_LABELS[0]);
      expect(counter.count()).toBe(1);
      for (const label of NON_UTF8_LABELS.slice(1)) {
        getCachedDecoder(label);
      }
      expect(counter.count()).toBe(NON_UTF8_LABELS.length);

      expect(getCachedDecoder(NON_UTF8_LABELS[NON_UTF8_LABELS.length - 1]!)).toBeDefined();
      expect(counter.count()).toBe(NON_UTF8_LABELS.length);

      getCachedDecoder(NON_UTF8_LABELS[0]);
      expect(counter.count()).toBe(NON_UTF8_LABELS.length + 1);
      expect(getCachedDecoder(NON_UTF8_LABELS[0])).not.toBe(first);
    } finally {
      counter.restore();
    }
  });
});
