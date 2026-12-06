import { execFileSync } from 'node:child_process';

import type { PackageManager, Runtime } from './types.js';

export interface InstallValidation {
  readonly ok: boolean;
  readonly skipInstall?: boolean;
  readonly guidance?: string;
}

export const RUNTIME_BINARY: Record<Runtime, string> = {
  node: 'node',
  bun: 'bun',
  deno: 'deno',
};

export interface RuntimePreflight {
  readonly ok: boolean;
  readonly guidance?: string;
}

export function preflightRuntimeBinary(runtime: Runtime): RuntimePreflight {
  if (runtime === 'node') { // capability-exempt: this CLI itself runs on Node, so the 'node' binary is always present; the check targets the GENERATED project's runtime
    return { ok: true };
  }

  const binary = RUNTIME_BINARY[runtime];
  try {
    execFileSync(binary, ['--version'], { stdio: ['ignore', 'ignore', 'pipe'] });
    return { ok: true };
  } catch {
    // capability-exempt: per-runtime install URL for the GENERATED project's runtime (user choice)
    const installUrl = runtime === 'bun' ? 'https://bun.sh' : 'https://deno.land';
    return {
      ok: false,
      guidance:
        `The selected ${runtime} runtime is not available on this machine.\n` +
        `Install it from ${installUrl}, or run create-nextrush with --no-install and ` +
        `--skip-runtime-check to scaffold for a remote/container target.`,
    };
  }
}

function readToolVersion(command: string): string {
  let stdout = '';
  let stderr = '';
  try {
    stdout = String(execFileSync(command, ['--version'], { stdio: ['pipe', 'pipe', 'pipe'] }));
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'stderr' in error) {
      stderr = String((error as { stderr: Buffer | string }).stderr);
    }
  }

  const combined = `${stdout} ${stderr}`;
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(combined);
  if (!match) {
    return '';
  }
  const major = match[1];
  const minor = match[2];
  const patch = match[3];
  if (major === undefined || minor === undefined || patch === undefined) {
    return '';
  }
  return `${major}.${minor}.${patch}`;
}

function isYarnClassic(): boolean {
  const version = readToolVersion('yarn');
  return version.startsWith('1.');
}

function readNpmAllowScripts(): string {
  try {
    const stdout = execFileSync('npm', ['config', 'get', 'allow-scripts'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return String(stdout).trim();
  } catch {
    return '';
  }
}

export function validatePackageManager(pm: PackageManager): InstallValidation {
  switch (pm) {
    case 'yarn': {
      if (isYarnClassic()) {
        return {
          ok: true,
          guidance:
            'Yarn Classic detected.\n\n' +
            'This project works with Yarn Classic, but some tooling may behave differently ' +
            'than under Yarn Berry (v4). If you prefer Yarn 4, run:\n' +
            '  corepack enable\n' +
            '  corepack prepare yarn@stable --activate\n\n' +
            'Continuing the install with Yarn Classic.',
        };
      }
      return { ok: true };
    }

    case 'npm': {
      const allowScripts = readNpmAllowScripts();
      if (allowScripts && allowScripts !== 'null' && allowScripts !== 'undefined') {
        return {
          ok: true,
          skipInstall: true,
          guidance:
            `Detected global npm configuration:\n\n` +
            `  allow-scripts=${allowScripts}\n\n` +
            'Modern npm versions reject automatic installation for new projects when this setting exists.\n\n' +
            'Automatic dependency installation has been skipped.\n\n' +
            'To continue:\n\n' +
            '  1. Remove allow-scripts from ~/.npmrc\n\n' +
            '     or\n\n' +
            '  2. Configure allowScripts inside the project\n\n' +
            'Then run:\n\n' +
            '  npm install',
        };
      }
      return { ok: true };
    }

    default:
      return { ok: true };
  }
}
