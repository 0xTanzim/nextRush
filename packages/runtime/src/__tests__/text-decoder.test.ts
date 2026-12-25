import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeTextBytes } from '../text-decoder';

describe('decodeTextBytes caching', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reuses cached TextDecoder instances when alternating between non-UTF-8 encodings', () => {
    const NativeTextDecoder = globalThis.TextDecoder;
    const seen: string[] = [];
    vi.spyOn(globalThis, 'TextDecoder').mockImplementation(function (
      this: TextDecoder,
      label?: string,
      options?: TextDecoderOptions
    ) {
      seen.push(String(label));
      return new NativeTextDecoder(label, options);
    } as unknown as typeof TextDecoder);

    const latin1Bytes = new Uint8Array([0x63, 0x61, 0x66, 0xe9]);
    const utf16Bytes = new Uint8Array([0x68, 0x00, 0x69, 0x00]);

    expect(decodeTextBytes(latin1Bytes, 'latin1')).toBe('café');
    expect(decodeTextBytes(utf16Bytes, 'utf-16le')).toBe('hi');
    expect(decodeTextBytes(latin1Bytes, 'latin1')).toBe('café');
    expect(decodeTextBytes(utf16Bytes, 'utf-16le')).toBe('hi');

    const latin1Count = seen.filter((l) => l === 'latin1').length;
    const utf16Count = seen.filter((l) => l === 'utf-16le').length;
    expect(latin1Count).toBe(1);
    expect(utf16Count).toBe(1);
  });

  it('bounds the non-UTF-8 decoder cache at 16 entries and evicts the oldest entry', () => {
    const NativeTextDecoder = globalThis.TextDecoder;
    const constructed: string[] = [];
    vi.spyOn(globalThis, 'TextDecoder').mockImplementation(function (
      this: TextDecoder,
      label?: string,
      options?: TextDecoderOptions
    ) {
      constructed.push(String(label));
      return new NativeTextDecoder(label, options);
    } as unknown as typeof TextDecoder);

    const bytes = new Uint8Array([0x41]);
    const encodings = [
      'iso-8859-2',
      'iso-8859-3',
      'iso-8859-4',
      'iso-8859-5',
      'iso-8859-6',
      'iso-8859-7',
      'iso-8859-8',
      'iso-8859-10',
      'iso-8859-13',
      'iso-8859-14',
      'iso-8859-15',
      'iso-8859-16',
      'windows-1250',
      'windows-1251',
      'windows-1252',
      'windows-1253',
      'windows-1254',
    ];

    for (const enc of encodings) {
      expect(decodeTextBytes(bytes, enc)).toBe('A');
    }
    expect(constructed.length).toBe(17);

    constructed.length = 0;
    expect(decodeTextBytes(bytes, 'windows-1254')).toBe('A');
    expect(decodeTextBytes(bytes, 'iso-8859-3')).toBe('A');
    expect(constructed).toEqual([]);

    expect(decodeTextBytes(bytes, 'iso-8859-2')).toBe('A');
    expect(constructed).toEqual(['iso-8859-2']);
  });

  it('promotes hot encodings on cache hit (O(1) LRU) so churn never evicts them', async () => {
    vi.resetModules();
    const { decodeTextBytes: freshDecode } = await import('../text-decoder');
    const NativeTextDecoder = globalThis.TextDecoder;
    const constructed: string[] = [];
    vi.spyOn(globalThis, 'TextDecoder').mockImplementation(function (
      this: TextDecoder,
      label?: string,
      options?: TextDecoderOptions
    ) {
      constructed.push(String(label));
      return new NativeTextDecoder(label, options);
    } as unknown as typeof TextDecoder);

    const bytes = new Uint8Array([0x41]);
    const hotEncoding = 'iso-8859-1';
    expect(freshDecode(bytes, hotEncoding)).toBe('A');
    expect(freshDecode(bytes, 'utf-8')).toBe('A');
    expect(constructed).toEqual([hotEncoding, 'utf-8']);

    const coldEncodings = [
      'iso-8859-2',
      'iso-8859-3',
      'iso-8859-4',
      'iso-8859-5',
      'iso-8859-6',
      'iso-8859-7',
      'iso-8859-8',
      'iso-8859-10',
      'iso-8859-13',
      'iso-8859-14',
      'iso-8859-15',
      'iso-8859-16',
      'windows-1250',
      'windows-1251',
      'windows-1252',
      'windows-1253',
      'windows-1254',
      'windows-1255',
      'windows-1256',
      'windows-1257',
    ];

    constructed.length = 0;
    for (const enc of coldEncodings) {
      expect(freshDecode(bytes, enc)).toBe('A');
      expect(freshDecode(bytes, hotEncoding)).toBe('A');
      expect(freshDecode(bytes, 'utf-8')).toBe('A');
    }

    expect(constructed).toEqual(coldEncodings);

    constructed.length = 0;
    expect(freshDecode(bytes, hotEncoding)).toBe('A');
    expect(freshDecode(bytes, 'utf-8')).toBe('A');
    expect(constructed).toEqual([]);

    expect(freshDecode(bytes, 'iso-8859-2')).toBe('A');
    expect(constructed).toEqual(['iso-8859-2']);
  });
});
