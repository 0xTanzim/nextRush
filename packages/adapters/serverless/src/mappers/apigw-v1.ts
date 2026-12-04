/**
 * @nextrush/adapter-serverless - AWS API Gateway v1 (REST API) mapper.
 *
 * Payload format 1.0: single- and multi-value query params + headers, base64
 * bodies. Distinct from v2 (which is what Function URL / HTTP API use).
 *
 * @packageDocumentation
 */

import type { EventMapper } from '../types';
import { base64ToBytes, collectResponseHeaders, readResponsePayload } from './_v2';

/** API Gateway v1 (REST API) event (payload format 1.0) and ALB event. */
export interface ApiGatewayV1Event {
  httpMethod: string;
  path?: string;
  queryStringParameters?: Record<string, string | undefined> | null;
  multiValueQueryStringParameters?: Record<string, string[] | undefined> | null;
  headers?: Record<string, string | undefined> | null;
  multiValueHeaders?: Record<string, string[] | undefined> | null;
  body?: string | null;
  isBase64Encoded?: boolean;
  requestContext?: {
    elb?: { targetGroupArn?: string };
    identity?: { sourceIp?: string };
  } | null;
}

/** API Gateway v1 (REST API) and ALB result (payload format 1.0). */
export interface ApiGatewayV1Result {
  statusCode: number;
  statusDescription?: string;
  headers: Record<string, string>;
  multiValueHeaders?: Record<string, string[]>;
  body: string;
  isBase64Encoded: boolean;
}

function isSimpleQueryToken(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    const isAlphaNum = (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
    if (!isAlphaNum && c !== 45 && c !== 46 && c !== 95 && c !== 126) {
      return false;
    }
  }
  return true;
}

function buildQueryString(event: ApiGatewayV1Event): string {
  const multi = event.multiValueQueryStringParameters;
  const single = event.queryStringParameters;
  if (!multi && !single) return '';
  if (!multi && single) {
    let out = '';
    let fallback = false;
    for (const key in single) {
      const value = single[key];
      if (value === undefined) continue;
      if (!isSimpleQueryToken(key) || !isSimpleQueryToken(value)) {
        fallback = true;
        break;
      }
      out += out === '' ? `?${key}=${value}` : `&${key}=${value}`;
    }
    if (!fallback) return out;
  }
  const params = new URLSearchParams();
  if (multi) {
    for (const key in multi) {
      const values = multi[key];
      if (values !== undefined) {
        for (const value of values) params.append(key, value);
      }
    }
  } else if (single) {
    for (const key in single) {
      const value = single[key];
      if (value !== undefined) params.append(key, value);
    }
  }
  const s = params.toString();
  return s === '' ? '' : `?${s}`;
}

function toRequest(event: ApiGatewayV1Event): Request {
  if (typeof event.httpMethod !== 'string') {
    throw new Error(
      '[nextrush/serverless] The apigw-v1 mapper received an event with no httpMethod. This usually ' +
        'means the event came from a different payload format (API Gateway v2, GCF, or Azure) or an ' +
        'incomplete test fixture — pass a real API Gateway REST API (v1) event.'
    );
  }
  const method =
    event.httpMethod === 'GET' ||
    event.httpMethod === 'POST' ||
    event.httpMethod === 'PUT' ||
    event.httpMethod === 'DELETE' ||
    event.httpMethod === 'PATCH' ||
    event.httpMethod === 'HEAD' ||
    event.httpMethod === 'OPTIONS'
      ? event.httpMethod
      : event.httpMethod.toUpperCase();
  const url = `http://localhost${event.path ?? '/'}${buildQueryString(event)}`;

  const headers = new Headers();
  if (event.multiValueHeaders) {
    for (const name in event.multiValueHeaders) {
      const values = event.multiValueHeaders[name];
      if (values !== undefined) for (const value of values) headers.append(name, value);
    }
  } else if (event.headers) {
    for (const name in event.headers) {
      const value = event.headers[name];
      if (value !== undefined) headers.set(name, value);
    }
  }

  if (!headers.has('x-forwarded-for') && event.requestContext?.identity?.sourceIp) {
    headers.set('x-forwarded-for', event.requestContext.identity.sourceIp);
  }

  const bodilessMethod = method === 'GET' || method === 'HEAD';
  let body: BodyInit | undefined;
  if (!bodilessMethod && event.body !== undefined && event.body !== null) {
    body = event.isBase64Encoded === true ? (base64ToBytes(event.body) as BodyInit) : event.body;
  }

  return new Request(url, { method, headers, body });
}

async function fromResponse(response: Response, event?: ApiGatewayV1Event): Promise<ApiGatewayV1Result> {
  const { headers, cookies: setCookies } = collectResponseHeaders(response);
  const multiValueHeaders = setCookies.length > 0 ? { 'set-cookie': setCookies } : undefined;
  const { body, isBase64Encoded } = await readResponsePayload(response);

  const isAlb = event?.requestContext?.elb !== undefined;
  const statusDescription = isAlb
    ? `${String(response.status)} ${response.statusText || 'OK'}`
    : undefined;

  return {
    statusCode: response.status,
    ...(statusDescription !== undefined ? { statusDescription } : {}),
    headers,
    ...(multiValueHeaders !== undefined ? { multiValueHeaders } : {}),
    body,
    isBase64Encoded,
  };
}

/** AWS API Gateway v1 / REST API and ALB (payload format 1.0) EventMapper. */
export const apigwV1: EventMapper<ApiGatewayV1Event, ApiGatewayV1Result> = {
  name: 'apigw-v1',
  toRequest,
  fromResponse,
  detect: (event) => typeof event.httpMethod === 'string' && (event as { version?: string }).version !== '2.0',
};
