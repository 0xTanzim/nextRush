import { describeThrown } from '@nextrush/errors';

const MISSING_MODULE_PATTERN = /Cannot find (?:module|package) '(@nextrush\/ax)'/;

export function describeMissingAxPeerError(err: unknown): string | null {
  const message = err instanceof Error ? err.message : describeThrown(err);
  if (!MISSING_MODULE_PATTERN.test(message)) {
    return null;
  }

  return (
    '[AX_PEER_MISSING] `nextrush/ax` requires `@nextrush/ax`. Install it with `pnpm add @nextrush/ax`.'
  );
}
