import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { toPackageName } from './utils.js';

export interface WorkspaceOk {
  readonly ok: true;
  readonly destination: string;
  readonly packageName: string;
  readonly policy: string;
}

export interface WorkspaceFailure {
  readonly ok: false;
  readonly guidance: string;
}

export type WorkspaceResolution = WorkspaceOk | WorkspaceFailure;

export function isSupportedWorkspace(cwd: string): boolean {
  const manifest = join(cwd, 'pnpm-workspace.yaml');
  if (!existsSync(manifest)) return false;

  try {
    const content = readFileSync(manifest, 'utf-8');
    return content.includes('apps/*');
  } catch {
    return false;
  }
}

export function resolveWorkspaceDestination(name: string, cwd: string): WorkspaceResolution {
  if (!isSupportedWorkspace(cwd)) {
    return {
      ok: false,
      guidance:
        'No supported workspace detected. create-nextrush workspace mode requires a pnpm ' +
        'workspace with an `apps/*` packages glob (pnpm-workspace.yaml). Run in the workspace ' +
        'root, or scaffold a standalone project without --workspace.',
    };
  }

  const packageName = toPackageName(name);
  return {
    ok: true,
    destination: join(cwd, 'apps', packageName),
    packageName,
    policy: 'pnpm workspace (apps/*)',
  };
}
