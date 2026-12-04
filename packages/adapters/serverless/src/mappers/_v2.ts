/**
 * @nextrush/adapter-serverless - Shared API Gateway v2 payload-format core.
 *
 * AWS Lambda Function URL and API Gateway v2 (HTTP API) both use payload
 * format 2.0. The event↔Request/Response translation is identical; only the
 * mapper `name` differs. This module owns that shared logic so the two mappers
 * cannot drift.
 *
 * @packageDocumentation
 */

/** API Gateway v2 / Lambda Function URL event (payload format 2.0). */
export interface ApiGatewayV2Event {
  version?: string;
  rawPath?: string;
  rawQueryString?: string;
  cookies?: string[];
  headers?: Record<string, string | undefined>;
  requestContext: { http: { method: string; path?: string; sourceIp?: string } };
  body?: string;
  isBase64Encoded?: boolean;
}

/** API Gateway v2 / Lambda Function URL result (payload format 2.0). */
export interface ApiGatewayV2Result {
  statusCode: number;
  headers: Record<string, string>;
  cookies?: string[];
  body: string;
  isBase64Encoded: boolean;
}

export const TEXT_CONTENT_TYPE =
  /^text\/|^application\/(json|xml|javascript|graphql|x-www-form-urlencoded)|\+json|\+xml/i;

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function collectResponseHeaders(response: Response): {
  headers: Record<string, string>;
  cookies: string[];
} {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    if (name !== 'set-cookie') headers[name] = value;
  });
  return { headers, cookies: response.headers.getSetCookie() };
}

export async function readResponsePayload(
  response: Response
): Promise<{ body: string; isBase64Encoded: boolean }> {
  if (response.body === null) {
    return { body: '', isBase64Encoded: false };
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (TEXT_CONTENT_TYPE.test(contentType)) {
    return { body: await response.text(), isBase64Encoded: false };
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0) {
    return { body: '', isBase64Encoded: false };
  }
  return { body: bytesToBase64(bytes), isBase64Encoded: true };
}

export function v2ToRequest(event: ApiGatewayV2Event): Request {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the type says non-optional, but this reads an untrusted external event that can violate its own type at runtime (see the guard below).
  const rawMethod = event.requestContext?.http?.method;
  if (typeof rawMethod !== 'string') {
    throw new Error(
      '[nextrush/serverless] Received an event with no requestContext.http.method — this mapper ' +
        'expects payload format 2.0 (AWS Lambda Function URL or API Gateway HTTP API). This usually ' +
        'means the event came from a different payload format (API Gateway v1, GCF, or Azure) or an ' +
        'incomplete test fixture.'
    );
  }
  const method = rawMethod.toUpperCase();
  const path = event.rawPath ?? '/';
  const qs = event.rawQueryString !== undefined && event.rawQueryString !== '' ? `?${event.rawQueryString}` : '';

  const headers = new Headers();
  const rawHeaders = event.headers;
  if (rawHeaders !== undefined) {
    for (const name in rawHeaders) {
      const value = rawHeaders[name];
      if (value !== undefined) headers.set(name, value);
    }
  }
  if (!headers.has('x-forwarded-for') && event.requestContext.http.sourceIp) {
    headers.set('x-forwarded-for', event.requestContext.http.sourceIp);
  }
  if (event.cookies !== undefined && event.cookies.length > 0) {
    headers.set('cookie', event.cookies.join('; '));
  }

  const bodilessMethod = method === 'GET' || method === 'HEAD';
  let body: BodyInit | undefined;
  if (!bodilessMethod && event.body !== undefined && event.body !== '') {
    body = event.isBase64Encoded === true ? (base64ToBytes(event.body) as BodyInit) : event.body;
  }

  return new Request(`http://localhost${path}${qs}`, { method, headers, body });
}

export async function v2FromResponse(response: Response): Promise<ApiGatewayV2Result> {
  const { headers, cookies } = collectResponseHeaders(response);
  const { body, isBase64Encoded } = await readResponsePayload(response);

  return {
    statusCode: response.status,
    headers,
    ...(cookies.length > 0 ? { cookies } : {}),
    body,
    isBase64Encoded,
  };
}
