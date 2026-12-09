function scanUtf8Bytes(text: string, limit: number): number {
  const len = text.length;
  let bytes = 0;
  for (let i = 0; i < len; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) {
      bytes += 1;
    } else if (c < 0x800) {
      bytes += 2;
    } else if (
      c >= 0xd800 &&
      c <= 0xdbff &&
      i + 1 < len &&
      (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00
    ) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
    if (bytes > limit) return bytes;
  }
  return bytes;
}

export function exceedsUtf8Limit(text: string, limit: number): boolean {
  if (text.length > limit) return true;
  if (text.length * 3 <= limit) return false;
  return scanUtf8Bytes(text, limit) > limit;
}

export function utf8ByteLength(text: string): number {
  return scanUtf8Bytes(text, Infinity);
}
