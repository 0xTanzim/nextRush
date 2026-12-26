import { NextRushError } from '@nextrush/errors';
import type { EventMapper } from '../types';
import {
  base64ToBytes,
  buildServerlessHeaders,
  buildServerlessRequest,
  collectResponseHeaders,
  normalizeAzureUrl,
  readResponsePayload,
} from './_shared';

export interface AzureEvent {
  method: string;
  url: string;
  headers?: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
}

export interface AzureResult {
  status: number;
  headers: Record<string, string>;
  cookies?: string[];
  body: string;
  isBase64Encoded: boolean;
}

function toRequest(event: AzureEvent): Request {
  if (typeof event.method !== 'string') {
    throw new NextRushError(
      '[nextrush/serverless] The azure mapper received an event with no method. This usually means ' +
        "the request-to-event bridge at your function's entry point is incomplete — check that it maps " +
        "req.method onto the event's method field before calling the handler.",
      { code: 'SERVERLESS_INVALID_EVENT', status: 400 }
    );
  }
  if (typeof event.url !== 'string') {
    throw new NextRushError(
      '[nextrush/serverless] The azure mapper received an event with no url. This usually means the ' +
        "request-to-event bridge at your function's entry point is incomplete — check that it maps " +
        "req.url onto the event's url field before calling the handler.",
      { code: 'SERVERLESS_INVALID_EVENT', status: 400 }
    );
  }
  const headers = buildServerlessHeaders('azure', event.headers);

  const method = event.method.toUpperCase();
  const bodilessMethod = method === 'GET' || method === 'HEAD';
  let body: BodyInit | undefined;
  if (!bodilessMethod && event.body !== undefined) {
    body = event.isBase64Encoded === true ? (base64ToBytes(event.body) as BodyInit) : event.body;
  }

  return buildServerlessRequest('azure', normalizeAzureUrl(event.url), { method, headers, body });
}

async function fromResponse(response: Response): Promise<AzureResult> {
  const { headers, cookies } = collectResponseHeaders(response);
  const { body, isBase64Encoded } = await readResponsePayload(response);

  return {
    status: response.status,
    headers,
    ...(cookies.length > 0 ? { cookies } : {}),
    body,
    isBase64Encoded,
  };
}

export const azure: EventMapper<AzureEvent, AzureResult> = {
  name: 'azure',
  toRequest,
  fromResponse,
  platformSourceIp: () => '',
};
