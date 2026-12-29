import { describeThrown } from '@nextrush/errors';
import { detectInstallCommand, type RuntimeInstallInfo } from './peer-guard.js';

const MISSING_MODULE_PATTERN = /Cannot find (?:module|package) '(@nextrush\/auth)'/;

export function describeMissingAuthPeerError(
  err: unknown,
  info?: RuntimeInstallInfo
): string | null {
  const message = err instanceof Error ? err.message : describeThrown(err);
  if (!MISSING_MODULE_PATTERN.test(message)) {
    return null;
  }

  return `[AUTH_PEER_MISSING] \`nextrush/auth\` requires \`@nextrush/auth\`. Install it with \`${detectInstallCommand(info)} @nextrush/auth\`.`;
}
