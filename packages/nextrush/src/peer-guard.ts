import { describeThrown } from '@nextrush/errors';

export function describeMissingPeerError(
  err: unknown,
  pattern: RegExp,
  subpath: string,
  peers: readonly string[]
): string | null {
  const message = err instanceof Error ? err.message : describeThrown(err);
  if (!pattern.test(message)) {
    return null;
  }
  const noun = peers.length === 1 ? 'an optional peer dependency' : 'optional peer dependencies';
  const pronoun = peers.length === 1 ? 'it' : 'them';
  const list = peers.join(' and ');
  return (
    `${subpath} requires ${list} as ${noun}, which ${peers.length === 1 ? 'is' : 'are'} not installed in this project. Install ${pronoun}:\n` +
    `  pnpm add ${peers.join(' ')}`
  );
}
