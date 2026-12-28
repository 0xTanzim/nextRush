import { describe, expect, it } from 'vitest';
import { HTTP_STATUS_MESSAGES, getHttpStatusMessage } from '../index';

describe('HTTP_STATUS_MESSAGES', () => {
  it('exports reason phrases covering 2xx, 3xx, 4xx, and 5xx statuses', () => {
    const expected: Record<number, string> = {
      200: 'OK',
      201: 'Created',
      202: 'Accepted',
      204: 'No Content',
      301: 'Moved Permanently',
      302: 'Found',
      303: 'See Other',
      304: 'Not Modified',
      307: 'Temporary Redirect',
      308: 'Permanent Redirect',
      400: 'Bad Request',
      401: 'Unauthorized',
      403: 'Forbidden',
      404: 'Not Found',
      409: 'Conflict',
      413: 'Payload Too Large',
      415: 'Unsupported Media Type',
      422: 'Unprocessable Entity',
      429: 'Too Many Requests',
      500: 'Internal Server Error',
      502: 'Bad Gateway',
      503: 'Service Unavailable',
      504: 'Gateway Timeout',
      511: 'Network Authentication Required',
    };

    for (const [statusText, reason] of Object.entries(expected)) {
      const status = Number(statusText);
      expect(HTTP_STATUS_MESSAGES[status]).toBe(reason);
      expect(getHttpStatusMessage(status)).toBe(reason);
    }
  });

  it('is frozen and falls back cleanly for unknown status codes', () => {
    expect(typeof HTTP_STATUS_MESSAGES).toBe('object');
    expect(Object.isFrozen(HTTP_STATUS_MESSAGES)).toBe(true);
    expect(getHttpStatusMessage(599)).toBe('HTTP Error 599');
  });
});
