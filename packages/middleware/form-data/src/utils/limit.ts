import { parseSizeLimit } from '@nextrush/http-codec/text';

export function parseLimit(limit: number | string | undefined, defaultLimit: number): number {
  return parseSizeLimit(limit, defaultLimit, 'form-data');
}
