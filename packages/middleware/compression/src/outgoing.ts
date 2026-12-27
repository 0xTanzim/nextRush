import { OUTGOING_RESPONSE } from '@nextrush/http-codec/symbols';
import type { Context, OutgoingResponseHandle } from '@nextrush/types';

export type OutgoingBody = string | Uint8Array | object;

export interface OutgoingResponseView {
  body(): OutgoingBody | null;

  header(name: string): string | undefined;

  replaceBody(body: Uint8Array): boolean;
}

interface RawOutgoingResponse {
  body?: unknown;
  getHeader?: (name: string) => string | number | string[] | undefined;
}

export function outgoingResponseOf(ctx: Context): OutgoingResponseView | null {
  const record = ctx[OUTGOING_RESPONSE];
  if (record !== undefined) return recordView(record);

  const raw = ctx.raw.res as RawOutgoingResponse | undefined;
  if (typeof raw?.getHeader !== 'function') return null;
  return rawView(raw);
}

function recordView(record: OutgoingResponseHandle): OutgoingResponseView {
  return {
    body: () => record.body,
    header: (name) => record.getHeader(name),
    replaceBody: (body) => record.setBody(body),
  };
}

function rawView(raw: RawOutgoingResponse): OutgoingResponseView {
  return {
    body: () => serializedBody(raw.body),
    header: (name) => firstValue(raw.getHeader?.(name)),
    replaceBody: (body) => {
      raw.body = body;
      return true;
    },
  };
}

function serializedBody(body: unknown): OutgoingBody | null {
  if (typeof body === 'function' || body === undefined || body === null) return null;
  return body;
}

function firstValue(value: string | number | string[] | undefined): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value[0];
  return undefined;
}
