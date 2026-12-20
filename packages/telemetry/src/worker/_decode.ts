import type { SpanExportRecord } from '../core/types';

const textDecoder = new TextDecoder();

export function decodeSpanRecord(payload: Uint8Array): SpanExportRecord | undefined {
  try {
    const parsed = JSON.parse(textDecoder.decode(payload)) as Partial<SpanExportRecord>;
    if (
      typeof parsed.traceId === 'string' &&
      typeof parsed.spanId === 'string' &&
      typeof parsed.name === 'string'
    ) {
      return parsed as SpanExportRecord;
    }
    return undefined;
  } catch {
    return undefined;
  }
}
