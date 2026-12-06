/// <reference types="node" />

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const DEFAULT_CONCURRENCY = 2;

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

function touchesTurboInputs(changed: readonly string[]): boolean {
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

async function runLocalVerification(includeWebsite: boolean): Promise<void> {
  const concurrency = Number(process.env.NEXTRUSH_PRE_PUSH_CONCURRENCY) || DEFAULT_CONCURRENCY;
  const filterArgs = includeWebsite ? [] : ['--filter=!website'];
  // eslint-disable-next-line no-console
  console.log(
    `ℹ pre-push: running local build/test/typecheck/lint (turbo-cached, concurrency=${concurrency}${includeWebsite ? '' : ', skipping website'})...`
  );
  await execFileAsync(
    'pnpm',
    [
      'exec',
      'turbo',
      'run',
      'build',
      'test',
      'typecheck',
      ...filterArgs,
      '--concurrency',
      String(concurrency),
    ],
    { stdio: 'inherit' } as never
  ).catch((err: unknown) => {
    // eslint-disable-next-line no-console
    console.error(
      '❌ pre-push blocked: local verification failed. Fix the problem above before pushing.'
    );
    throw err;
  });

  await execFileAsync('pnpm', ['lint'], { stdio: 'inherit' } as never).catch((err: unknown) => {
    // eslint-disable-next-line no-console
    console.error('❌ pre-push blocked: lint failed. Fix the problem above before pushing.');
    throw err;
  });

  if (!process.env.TURBO_TOKEN) {
    // eslint-disable-next-line no-console
    console.log(
      'ℹ pre-push: TURBO_TOKEN not set — turbo remote-cache upload skipped. Set it locally ' +
        'so CI can pull these artifacts instead of re-running.'
    );
  } else {
    // eslint-disable-next-line no-console
    console.log(
      'ℹ pre-push: turbo remote cache configured — artifacts uploaded; CI can pull them.'
    );
  }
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

  const includeWebsite =
    pushed.some((p) => p.remoteOid === ZERO_OID) ||
    changed.some((file) => file.startsWith('apps/website/') || file.startsWith('scripts/docs/'));

  await runLocalVerification(includeWebsite);
}

main().catch(() => {
  process.exitCode = 1;
});
