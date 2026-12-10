import { describeThrown } from '@nextrush/errors';

const MISSING_MODULE_PATTERN = /Cannot find (?:module|package) '(@nextrush\/class|@nextrush\/di)'/;

export function describeMissingClassPeerError(err: unknown): string | null {
  const message = err instanceof Error ? err.message : describeThrown(err);
  if (!MISSING_MODULE_PATTERN.test(message)) {
    return null;
  }

  return (
    'nextrush/class requires @nextrush/class and @nextrush/di as optional peer ' +
    'dependencies, which are not installed in this project. Install them:\n' +
    '  pnpm add @nextrush/class @nextrush/di'
  );
}
