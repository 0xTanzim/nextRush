export const TEXT_CONTENT_TYPE =
  /^text\/|^application\/(json|xml|javascript|graphql|x-www-form-urlencoded)|\+json|\+xml/i;

const HAS_NATIVE_TO_BASE64 =
  typeof (Uint8Array.prototype as unknown as { toBase64?: unknown }).toBase64 === 'function';
const HAS_NATIVE_FROM_BASE64 =
  typeof (Uint8Array as unknown as { fromBase64?: unknown }).fromBase64 === 'function';
const HAS_BUFFER = typeof Buffer === 'function';

export function bytesToBase64(bytes: Uint8Array): string {
  if (HAS_NATIVE_TO_BASE64) {
    return (bytes as unknown as { toBase64(): string }).toBase64();
  }
  if (HAS_BUFFER) {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const len = bytes.length;
  if (len <= 0x8000) {
    return btoa(String.fromCharCode(...bytes));
  }
  const chunks: string[] = [];
  for (let i = 0; i < len; i += 0x8000) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  }
  return btoa(chunks.join(''));
}

export function base64ToBytes(b64: string): Uint8Array {
  if (HAS_NATIVE_FROM_BASE64) {
    return (Uint8Array as unknown as { fromBase64(s: string): Uint8Array }).fromBase64(b64);
  }
  if (HAS_BUFFER) {
    return Buffer.from(b64, 'base64');
  }
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function collectResponseHeaders(response: Response): {
  headers: Record<string, string>;
  cookies: string[];
} {
  const headers = Object.create(null) as Record<string, string>;
  for (const [name, value] of response.headers) {
    if (name !== 'set-cookie') headers[name] = value;
  }
  return { headers, cookies: response.headers.getSetCookie() };
}

export async function readResponsePayload(
  response: Response
): Promise<{ body: string; isBase64Encoded: boolean }> {
  if (response.body === null) {
    return { body: '', isBase64Encoded: false };
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (
    contentType.startsWith('application/json') ||
    contentType.startsWith('text/') ||
    TEXT_CONTENT_TYPE.test(contentType)
  ) {
    return { body: await response.text(), isBase64Encoded: false };
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0) {
    return { body: '', isBase64Encoded: false };
  }
  return { body: bytesToBase64(bytes), isBase64Encoded: true };
}
