import { NextRushError } from '@nextrush/errors';
import type { EventMapper } from '../types';
import {
  base64ToBytes,
  buildServerlessHeaders,
  buildServerlessRequest,
  collectResponseHeaders,
  readResponsePayload,
  validateServerlessUrl,
} from './_shared';
import { appendPlatformHop, readPlatformSourceIp } from './_v2';

export interface GcfEvent {
  method: string;
  path?: string;
  query?: Record<string, string | string[] | undefined>;
  headers?: Record<string, string | string[] | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
  sourceIp?: string;
}

export interface GcfResult {
  statusCode: number;
  headers: Record<string, string>;
  cookies?: string[];
  body: string;
  isBase64Encoded: boolean;
}

export function gcfUrl(
  basePath: string,
  rawQuery: Record<string, string | string[] | undefined> | undefined
): string {
  let qs = '';
  if (rawQuery !== undefined) {
    const params = new URLSearchParams();
    for (const key in rawQuery) {
      if (!Object.hasOwn(rawQuery, key)) continue;
      const value = rawQuery[key];
      if (Array.isArray(value)) for (const v of value) params.append(key, v);
      else if (value !== undefined) params.append(key, value);
    }
    qs = params.toString();
  }
  const normalizedPath = validateServerlessUrl('gcf', basePath);
  const separator = normalizedPath.includes('?') ? '&' : '?';
  return `http://localhost${normalizedPath}${qs === '' ? '' : `${separator}${qs}`}`;
}

function toRequest(event: GcfEvent): Request {
  if (typeof event.method !== 'string') {
    throw new NextRushError(
      '[nextrush/serverless] The gcf mapper received an event with no method. This usually means the ' +
        'request-to-event bridge at your function\'s entry point is incomplete — check that it maps ' +
        "req.method onto the event's method field before calling the handler.",
      { code: 'SERVERLESS_INVALID_EVENT', status: 400 }
    );
  }
  const url = gcfUrl(event.path ?? '/', event.query);

  const headers = buildServerlessHeaders('gcf', event.headers);
  appendPlatformHop(headers, event.sourceIp);

  const method = event.method.toUpperCase();
  const bodilessMethod = method === 'GET' || method === 'HEAD';
  let body: BodyInit | undefined;
  if (!bodilessMethod && event.body !== undefined && event.body !== '') {
    body = event.isBase64Encoded === true ? (base64ToBytes(event.body) as BodyInit) : event.body;
  }

  return buildServerlessRequest('gcf', url, { method, headers, body });
}

async function fromResponse(response: Response): Promise<GcfResult> {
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

export const gcf: EventMapper<GcfEvent, GcfResult> = {
  name: 'gcf',
  toRequest,
  fromResponse,
  platformSourceIp: (event) => readPlatformSourceIp(event.sourceIp),
};
