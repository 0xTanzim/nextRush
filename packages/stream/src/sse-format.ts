/**
 * @nextrush/stream - Server-Sent Events wire formatting
 *
 * @packageDocumentation
 */

import type { SSEEvent } from '@nextrush/types';

/**
 * Format a single {@link SSEEvent} into its `text/event-stream` wire representation.
 *
 * @remarks
 * Handles every framing detail so handlers never touch it:
 * - `data`: objects are `JSON.stringify`'d; strings are sent verbatim.
 * - Multi-line `data` is split into one `data:` line per line, per the SSE spec
 *   (a raw `\n` inside a single `data:` field would corrupt the stream).
 * - Optional `event:`, `id:`, and `retry:` fields precede the data lines.
 * - The event is terminated by a blank line (`\n\n`).
 *
 * Carriage returns and newlines are stripped from `event`/`id` to prevent
 * field injection (a `\n` in `id` would otherwise start a new field/event).
 *
 * @param event - The event to format.
 * @returns The event as an SSE wire-format string.
 */
export function formatSSE(event: SSEEvent): string {
  const data = typeof event.data === 'string' ? event.data : JSON.stringify(event.data);
  if (event.event === undefined && event.id === undefined && event.retry === undefined) {
    return formatData(data);
  }

  let out = '';
  if (event.event !== undefined) {
    out += `event: ${sanitizeField(event.event)}\n`;
  }
  if (event.id !== undefined) {
    out += `id: ${sanitizeField(event.id)}\n`;
  }
  if (event.retry !== undefined) {
    const retry = Math.trunc(event.retry);
    if (Number.isFinite(retry) && retry >= 0) {
      out += `retry: ${String(retry)}\n`;
    }
  }
  return out + formatData(data);
}

function formatData(data: string): string {
  if (data.indexOf('\n') === -1 && data.indexOf('\r') === -1) {
    return `data: ${data}\n\n`;
  }

  let out = '';
  let start = 0;
  const len = data.length;
  for (let i = 0; i < len; i++) {
    const ch = data.charCodeAt(i);
    if (ch === 10 || ch === 13) {
      out += `data: ${data.slice(start, i)}\n`;
      if (ch === 13 && i + 1 < len && data.charCodeAt(i + 1) === 10) i++;
      start = i + 1;
    }
  }
  return `${out}data: ${data.slice(start)}\n\n`;
}

export function formatSSEComment(text = ''): string {
  return text.length === 0 ? ': \n\n' : `: ${sanitizeField(text)}\n\n`;
}

/** Strip CR/LF so a field value cannot inject additional SSE fields or events. */
function sanitizeField(value: string): string {
  return value.indexOf('\r') === -1 && value.indexOf('\n') === -1
    ? value
    : value.replace(/[\r\n]/g, '');
}
