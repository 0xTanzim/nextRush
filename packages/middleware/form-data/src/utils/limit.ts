import { parseSizeLimit } from '@nextrush/shared/text';

export function parseLimit(limit: number | string | undefined, defaultLimit: number): number {
  return parseSizeLimit(limit, defaultLimit, 'form-data');
}
