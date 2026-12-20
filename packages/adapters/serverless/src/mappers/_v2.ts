import { NextRushError } from '@nextrush/errors';
import { isValidClientIp } from '@nextrush/runtime';
import {
  TEXT_CONTENT_TYPE,
  base64ToBytes,
  bytesToBase64,
  collectResponseHeaders,
  readResponsePayload,
} from './_shared';

export {
  TEXT_CONTENT_TYPE,
  base64ToBytes,
  bytesToBase64,
  collectResponseHeaders,
  readResponsePayload,
};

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

export interface ApiGatewayV2Result {
  statusCode: number;
  headers: Record<string, string>;
  cookies?: string[];
  body: string;
  isBase64Encoded: boolean;
}

export function readPlatformSourceIp(sourceIp: string | undefined): string {
  if (sourceIp === undefined) return '';
  return isValidClientIp(sourceIp) ?? '';
}

export function appendPlatformHop(headers: Headers, sourceIp: string | undefined): void {
  const peer = readPlatformSourceIp(sourceIp);
  if (peer === '') return;
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded === null || forwarded.trim() === '') {
    headers.set('x-forwarded-for', peer);
    return;
  }
  const lastComma = forwarded.lastIndexOf(',');
  if (forwarded.slice(lastComma + 1).trim() === peer) return;
  headers.set('x-forwarded-for', `${forwarded}, ${peer}`);
}

export function readV2PlatformSourceIp(event: ApiGatewayV2Event): string {
  const context = event.requestContext as
    | { http?: { sourceIp?: string } | undefined }
    | undefined;
  return readPlatformSourceIp(context?.http?.sourceIp);
}

export function v2ToRequest(event: ApiGatewayV2Event): Request {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the type says non-optional, but this reads an untrusted external event that can violate its own type at runtime (see the guard below).
  const rawMethod = event.requestContext?.http?.method;
  if (typeof rawMethod !== 'string') {
    throw new NextRushError(
      '[nextrush/serverless] Received an event with no requestContext.http.method — this mapper ' +
        'expects payload format 2.0 (AWS Lambda Function URL or API Gateway HTTP API). This usually ' +
        'means the event came from a different payload format (API Gateway v1, GCF, or Azure) or an ' +
        'incomplete test fixture.',
      { code: 'SERVERLESS_INVALID_EVENT', status: 400 }
    );
  }
  const method =
    rawMethod === 'GET' ||
    rawMethod === 'POST' ||
    rawMethod === 'PUT' ||
    rawMethod === 'DELETE' ||
    rawMethod === 'PATCH' ||
    rawMethod === 'QUERY' ||
    rawMethod === 'HEAD' ||
    rawMethod === 'OPTIONS'
      ? rawMethod
      : rawMethod.toUpperCase();
  const path = event.rawPath ?? '/';
  const qs = event.rawQueryString !== undefined && event.rawQueryString !== '' ? `?${event.rawQueryString}` : '';

  const headers = new Headers();
  const rawHeaders = event.headers;
  if (rawHeaders !== undefined) {
    for (const name in rawHeaders) {
      if (!Object.hasOwn(rawHeaders, name)) continue;
      const value = rawHeaders[name];
      if (value !== undefined) headers.set(name, value);
    }
  }
  appendPlatformHop(headers, event.requestContext.http.sourceIp);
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
