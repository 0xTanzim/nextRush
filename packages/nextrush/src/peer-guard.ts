import { describeThrown } from '@nextrush/errors';

export interface RuntimeInstallInfo {
  readonly versions?: { readonly bun?: string };
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export function detectInstallCommand(info?: RuntimeInstallInfo): string {
  const proc = (globalThis as { process?: RuntimeInstallInfo }).process;
  const env = info?.env ?? proc?.env;
  const ua = env?.npm_config_user_agent ?? '';
  if (ua.startsWith('pnpm/')) return 'pnpm add';
  if (ua.startsWith('bun/')) return 'bun add';
  if (ua.startsWith('yarn/')) return 'yarn add';
  if (ua.startsWith('npm/')) return 'npm install';
  const versions = info?.versions ?? proc?.versions;
  if (typeof versions?.bun === 'string' && versions.bun.length > 0) {
    return 'bun add';
  }
  return 'pnpm add';
}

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
    `  ${detectInstallCommand()} ${peers.join(' ')}`
  );
}
