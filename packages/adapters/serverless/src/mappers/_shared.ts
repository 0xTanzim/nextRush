import { NextRushError } from '@nextrush/errors';

export const TEXT_CONTENT_TYPE =
  /^text\/|^application\/(json|xml|javascript|graphql|x-www-form-urlencoded)|\+json|\+xml/i;

export function validateServerlessUrl(
  provider: string,
  rawUrl: string,
  options?: { readonly allowExternalHttpOrigin?: boolean }
): string {
  for (let i = 0; i < rawUrl.length; i++) {
    const code = rawUrl.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 92 || code === 0x23) {
      throw invalidServerlessUrl(provider);
    }
  }
  let pathAndQuery = rawUrl;
  if (/^https?:\/\//i.test(rawUrl)) {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch (cause: unknown) {
      throw invalidServerlessUrl(provider, cause);
    }
    const isLocalOrigin =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]';
    if (
      parsed.username !== '' ||
      parsed.password !== '' ||
      (!options?.allowExternalHttpOrigin && !isLocalOrigin)
    ) {
      throw invalidServerlessUrl(provider);
    }
    pathAndQuery = `${parsed.pathname}${parsed.search}`;
  }

  const queryIndex = pathAndQuery.indexOf('?');
  const pathOnly = queryIndex === -1 ? pathAndQuery : pathAndQuery.slice(0, queryIndex);
  if (
    pathAndQuery.length === 0 ||
    pathAndQuery.charCodeAt(0) !== 47 ||
    pathOnly.includes('//') ||
    pathAndQuery.includes('#')
  ) {
    throw invalidServerlessUrl(provider);
  }
  for (let i = 0; i < pathAndQuery.length; i++) {
    const code = pathAndQuery.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 92) {
      throw invalidServerlessUrl(provider);
    }
  }
  return pathAndQuery;
}

function invalidServerlessUrl(provider: string, cause?: unknown): NextRushError {
  return new NextRushError(
    `[nextrush/serverless] The ${provider} mapper received an invalid request URL. Expected a local-origin URL or a relative path starting with a single "/".`,
    { code: 'SERVERLESS_INVALID_EVENT', status: 400, ...(cause !== undefined ? { cause } : {}) }
  );
}

export function normalizeAzureUrl(rawUrl: string): string {
  const relativeUrl = validateServerlessUrl('azure', rawUrl, { allowExternalHttpOrigin: true });
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  return `http://localhost${relativeUrl}`;
}

export function buildServerlessHeaders(
  provider: string,
  source:
    | Iterable<readonly [string, string]>
    | Record<string, string | string[] | undefined>
    | null
    | undefined
): Headers {
  const headers = new Headers();
  if (source == null) return headers;
  try {
    if (Symbol.iterator in source) {
      for (const [name, value] of source) headers.append(name, value);
      return headers;
    }
    for (const name in source) {
      if (!Object.hasOwn(source, name)) continue;
      const value = source[name];
      if (value === undefined) continue;
      if (Array.isArray(value)) for (const v of value) headers.append(name, v);
      else headers.set(name, value);
    }
    return headers;
  } catch (err: unknown) {
    throw new NextRushError(
      `[nextrush/serverless] The ${provider} mapper received an invalid HTTP header.`,
      { code: 'SERVERLESS_INVALID_EVENT', status: 400, cause: err }
    );
  }
}

export function buildServerlessRequest(
  provider: string,
  url: string,
  init: RequestInit
): Request {
  try {
    return new Request(url, init);
  } catch (err: unknown) {
    throw new NextRushError(
      `[nextrush/serverless] The ${provider} mapper received an invalid HTTP method or URL.`,
      { code: 'SERVERLESS_INVALID_EVENT', status: 400, cause: err }
    );
  }
}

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

export function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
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

export function isTextualContentType(contentType: string): boolean {
  return (
    contentType.startsWith('application/json') ||
    contentType.startsWith('text/') ||
    TEXT_CONTENT_TYPE.test(contentType)
  );
}

export function isCompressedContentEncoding(encoding: string | null): boolean {
  if (!encoding) return false;
  const parts = encoding.split(',');
  for (const raw of parts) {
    const token = raw.trim().toLowerCase();
    if (token !== '' && token !== 'identity') {
      return true;
    }
  }
  return false;
}

export async function readResponsePayload(
  response: Response
): Promise<{ body: string; isBase64Encoded: boolean }> {
  if (response.body === null) {
    return { body: '', isBase64Encoded: false };
  }
  const contentType = response.headers.get('content-type') ?? '';
  const contentEncoding = response.headers.get('content-encoding');
  if (isTextualContentType(contentType) && !isCompressedContentEncoding(contentEncoding)) {
    return { body: await response.text(), isBase64Encoded: false };
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0) {
    return { body: '', isBase64Encoded: false };
  }
  return { body: bytesToBase64(bytes), isBase64Encoded: true };
}
