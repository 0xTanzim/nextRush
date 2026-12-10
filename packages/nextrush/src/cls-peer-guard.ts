import { describeThrown } from '@nextrush/errors';

const MISSING_CLS_MODULE_PATTERN = /Cannot find (?:module|package) '@nextrush\/cls'/;

export function describeMissingClsPeerError(err: unknown): string | null {
  const message = err instanceof Error ? err.message : describeThrown(err);
  if (!MISSING_CLS_MODULE_PATTERN.test(message)) {
    return null;
  }

  return (
    'nextrush/cls requires @nextrush/cls as an optional peer dependency, ' +
    'which is not installed in this project. Install it:\n' +
    '  pnpm add @nextrush/cls'
  );
}
