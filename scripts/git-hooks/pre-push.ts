/// <reference types="node" />

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SKIP_HEAVY_CHECK = /\.(md|mdx)$|(^|\/)\.changeset\/|(^|\/)\.github\/|(^|\/)\.kiro\//;

const ZERO_OID = '0000000000000000000000000000000000000000';

interface PushedRef {
  readonly localRef: string;
  readonly localOid: string;
  readonly remoteRef: string;
  readonly remoteOid: string;
}

async function getPushedRefs(): Promise<PushedRef[]> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on('data', (chunk: Buffer) => chunks.push(chunk));
    process.stdin.on('end', () => {
      const lines = Buffer.concat(chunks).toString('utf8').trim().split('\n').filter(Boolean);
      resolve(
        lines.map((line) => {
          const [localRef, localOid, remoteRef, remoteOid] = line.split(/\s+/);
          return { localRef, localOid, remoteRef, remoteOid };
        })
      );
    });
    process.stdin.on('error', reject);
  });
}

async function getChangedFiles(push: PushedRef): Promise<string[]> {
  if (push.remoteOid === ZERO_OID) return [];
  if (push.localOid === ZERO_OID) return [];
  const { stdout } = await execFileAsync('git', [
    'diff',
    '--name-only',
    push.remoteOid,
    push.localOid,
  ]);
  return stdout.split('\n').filter(Boolean);
}

function shouldVerify(pushed: readonly PushedRef[], changed: readonly string[]): boolean {
  if (pushed.some((p) => p.remoteOid === ZERO_OID)) return true;
  return changed.some((file) => !SKIP_HEAVY_CHECK.test(file));
}

async function runReleaseStateGuard(): Promise<void> {
  // eslint-disable-next-line no-console
  console.log('ℹ pre-push: running release-state guard...');
  await execFileAsync('pnpm', ['verify:release-state'], { stdio: 'inherit' } as never).catch(
    (err: unknown) => {
      // eslint-disable-next-line no-console
      console.error(
        '❌ pre-push blocked: release-state guard failed. Fix the problem above before pushing.'
      );
      throw err;
    }
  );
}

async function runLocalVerification(): Promise<void> {
  // eslint-disable-next-line no-console
  console.log('ℹ pre-push: running CI-equivalent gate (scripts/prepush-gate.sh)...');
  await execFileAsync('bash', ['scripts/prepush-gate.sh'], { stdio: 'inherit' } as never).catch(
    (err: unknown) => {
      // eslint-disable-next-line no-console
      console.error(
        '❌ pre-push blocked: CI-equivalent gate failed. Fix the problem above before pushing.'
      );
      throw err;
    }
  );
}

async function main(): Promise<void> {
  if (process.env.CI) {
    // eslint-disable-next-line no-console
    console.log('ℹ pre-push: CI detected — skipping hook (CI runs its own verification).');
    return;
  }

  await runReleaseStateGuard();

  const pushed = await getPushedRefs();
  if (pushed.length === 0) return;

  const changed = (await Promise.all(pushed.map(getChangedFiles))).flat();
  if (!shouldVerify(pushed, changed)) {
    // eslint-disable-next-line no-console
    console.log(
      'ℹ pre-push: push only touches docs/markdown — skipping local build/test/typecheck/lint.'
    );
    return;
  }

  await runLocalVerification();
}

main().catch(() => {
  process.exitCode = 1;
});
