import { HeaderValidationError } from '@nextrush/errors';
import { assertHeaderSafe as assertHeaderSafeCodec } from '@nextrush/http-codec/http';

const createHeaderValidationError = (_kind: 'field' | 'value', message: string): Error =>
  new HeaderValidationError(message);

export function assertHeaderSafe(field: string, value: string | number | string[]): void {
  assertHeaderSafeCodec(field, value, createHeaderValidationError);
}

export function isBodylessResponse(method: string, status: number): boolean {
  return method === 'HEAD' || status === 204 || status === 304 || (status >= 100 && status < 200);
}
