import { describeMissingPeerError } from './peer-guard';

const MISSING_MODULE_PATTERN = /Cannot find (?:module|package) '(@nextrush\/class|@nextrush\/di)'/;

export function describeMissingClassPeerError(err: unknown): string | null {
  return describeMissingPeerError(err, MISSING_MODULE_PATTERN, 'nextrush/class', [
    '@nextrush/class',
    '@nextrush/di',
  ]);
}
