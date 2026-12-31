import { describeThrown } from '@nextrush/errors';
import { detectInstallCommand, type RuntimeInstallInfo } from './peer-guard.js';

const MISSING_MODULE_PATTERN = /Cannot find (?:module|package) '(@nextrush\/tenancy)'/;

export function describeMissingTenancyPeerError(
  err: unknown,
  info?: RuntimeInstallInfo
): string | null {
  const message = err instanceof Error ? err.message : describeThrown(err);
  if (!MISSING_MODULE_PATTERN.test(message)) {
    return null;
  }

  return `[TENANCY_PEER_MISSING] \`nextrush/tenancy\` requires \`@nextrush/tenancy\`. Install it with \`${detectInstallCommand(info)} @nextrush/tenancy\`.`;
}
