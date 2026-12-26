import type { Context } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { json } from '../parsers/json.js';
import { DEFAULT_JSON_MAX_DEPTH } from '../constants.js';

function ctxWith(body: string): Context {
  const bytes = new TextEncoder().encode(body);
  return {
    method: 'POST',
    path: '/',
    headers: { 'content-type': 'application/json', 'content-length': String(bytes.byteLength) },
    bodySource: {
      text: async () => body,
      buffer: async () => bytes,
      json: async () => JSON.parse(body),
      get consumed() {
        return false;
      },
      get contentLength() {
        return bytes.byteLength;
      },
      get contentType() {
        return 'application/json';
      },
    },
  } as unknown as Context;
}

describe('JSON default depth guard (BP-6)', () => {
  it('rejects nesting deeper than the default limit', async () => {
    const depth = DEFAULT_JSON_MAX_DEPTH + 5;
    const body = '['.repeat(depth) + ']'.repeat(depth);
    const next = vi.fn().mockResolvedValue(undefined);
    await expect(json()(ctxWith(body), next)).rejects.toMatchObject({
      code: 'JSON_DEPTH_EXCEEDED',
    });
  });

});
