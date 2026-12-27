import { describeMissingPeerError } from './peer-guard';

const MISSING_CLS_MODULE_PATTERN = /Cannot find (?:module|package) '@nextrush\/cls'/;

export function describeMissingClsPeerError(err: unknown): string | null {
  return describeMissingPeerError(err, MISSING_CLS_MODULE_PATTERN, 'nextrush/cls', [
    '@nextrush/cls',
  ]);
}
