/// <reference types="node" />

import { spawn, spawnSync } from 'node:child_process';
import { cpus } from 'node:os';

const SKIP_HEAVY_CHECK = /\.(md|mdx)$|(^|\/)\.changeset\/|(^|\/)\.github\/|(^|\/)\.kiro\//;

const ZERO_OID = '0000000000000000000000000000000000000000';

interface PushedRef {
  readonly localRef: string;
  readonly localOid: string;
  readonly remoteRef: string;
  readonly remoteOid: string;
}

function runStreaming(command: string, args: readonly string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], { stdio: 'inherit' });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(' ')} exited with code ${String(code)}`));
    });
  });
}

async function diffNames(args: readonly string[]): Promise<string[]> {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { stdout } = await promisify(execFile)('git', [...args]);
  return stdout.split('\n').filter(Boolean);
}

async function getPushedRefs(): Promise<PushedRef[]> {
  if (process.stdin.isTTY) return [];
  const chunks: Buffer[] = [];
  process.stdin.on('data', (chunk: Buffer) => chunks.push(chunk));
  await new Promise<void>((resolve, reject) => {
    process.stdin.on('end', resolve);
    process.stdin.on('error', reject);
  });
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (text.length === 0) return [];
  return text.split('\n').map((line) => {
    const [localRef = '', localOid = '', remoteRef = '', remoteOid = ''] = line.split(/\s+/);
    return { localRef, localOid, remoteRef, remoteOid };
  });
}

async function getChangedFiles(push: PushedRef): Promise<string[]> {
  if (push.remoteOid === ZERO_OID || push.localOid === ZERO_OID) return [];
  return diffNames(['diff', '--name-only', push.remoteOid, push.localOid]);
}

function shouldVerify(pushed: readonly PushedRef[], changed: readonly string[]): boolean {
  if (pushed.some((p) => p.remoteOid === ZERO_OID)) return true;
  return changed.some((file) => !SKIP_HEAVY_CHECK.test(file));
}

function gateTier(): 'affected' | 'fast' | 'full' {
  const raw = process.env.NEXTRUSH_GATE_TIER;
  if (raw === undefined || raw === 'affected') return 'affected';
  if (raw === 'fast') return 'fast';
  if (raw === 'full') return 'full';
  console.log(`ℹ pre-push: unknown NEXTRUSH_GATE_TIER="${raw}" — using affected.`);
  return 'affected';
}

async function runReleaseStateGuard(): Promise<void> {
  console.log('ℹ pre-push: running release-state guard...');
  try {
    if (typeof (globalThis as { Bun?: unknown }).Bun === 'undefined') {
      await runStreaming('node', ['--experimental-strip-types', 'scripts/verify-release-state.ts']);
    } else {
      await runStreaming('pnpm', ['verify:release-state']);
    }
  } catch {
    console.error('❌ pre-push blocked: release-state guard failed (see output above).');
    throw new Error('release-state guard failed');
  }
}

function allowedCpuList(cap: number): string | null {
  const probe = spawnSync('sh', ['-c', 'command -v taskset >/dev/null && command -v nice >/dev/null'], {
    encoding: 'utf8',
  });
  if (probe.status !== 0) return null;
  const affinity = spawnSync('taskset', ['-pc', String(process.pid)], { encoding: 'utf8' });
  if (affinity.status !== 0) return null;
  const match = /:\s*([0-9,-]+)\s*$/.exec(affinity.stdout.trim());
  if (match === null) return null;
  const ids: number[] = [];
  for (const part of match[1].split(',')) {
    const range = part.split('-');
    if (range.length === 2) {
      for (let id = Number(range[0]); id <= Number(range[1]); id++) ids.push(id);
    } else {
      ids.push(Number(part));
    }
  }
  if (ids.length <= cap) return null;
  return ids.slice(0, cap).join(',');
}

function localCoreCap(): number {
  const raw = process.env.NEXTRUSH_GATE_CORES;
  if (raw !== undefined) {
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  return Math.max(1, Math.floor(cpus().length / 2));
}

async function runLocalVerification(): Promise<void> {
  const tier = gateTier();
  const args = [tier];
  const cap = localCoreCap();
  const total = cpus().length;
  console.log(
    `ℹ pre-push: running CPU-safe gate (${tier} tier, scripts/prepush-gate.sh)${
      cap > 0 && cap < total ? ` capped to ${String(cap)}/${String(total)} cores` : ''
    }...`
  );
  process.env.TURBO_CONCURRENCY ??= '50%';
  try {
    const cpuList = process.platform === 'linux' && cap > 0 && cap < total ? allowedCpuList(cap) : null;
    if (cpuList !== null) {
      await runStreaming('taskset', [
        '-c',
        cpuList,
        'nice',
        '-n',
        '10',
        'bash',
        'scripts/prepush-gate.sh',
        ...args,
      ]);
    } else {
      await runStreaming('bash', ['scripts/prepush-gate.sh', ...args]);
    }
  } catch {
    console.error('❌ pre-push blocked: CI-equivalent gate failed (see output above).');
    throw new Error('CI-equivalent gate failed');
  }
}

async function runChangesetGuardIfApplicable(pushed: readonly PushedRef[]): Promise<void> {
  const isMainPush = pushed.some((p) => p.remoteRef === 'refs/heads/main');
  if (isMainPush) return;
  const first = pushed[0];
  if (first.localOid === ZERO_OID) return;
  const baseRef = process.env.NEXTRUSH_BASE_REF ?? 'origin/main';
  const probe = spawnSync('git', ['rev-parse', '--verify', baseRef], { encoding: 'utf8' });
  if (probe.status !== 0) return;
  console.log(`ℹ pre-push: running changeset guard against ${baseRef}...`);
  try {
    await runStreaming('pnpm', ['validate:changeset-guard', '--base', baseRef, '--head', first.localOid]);
  } catch {
    console.error('❌ pre-push blocked: changeset guard failed (see output above).');
    throw new Error('changeset guard failed');
  }
}

async function main(): Promise<void> {
  if (process.env.CI) {
    console.log('ℹ pre-push: CI detected — skipping hook (CI runs its own verification).');
    return;
  }

  await runReleaseStateGuard();

  const pushed = await getPushedRefs();
  if (pushed.length === 0) return;

  await runChangesetGuardIfApplicable(pushed);

  let changed: string[];
  try {
    changed = (await Promise.all(pushed.map(getChangedFiles))).flat();
  } catch {
    changed = pushed.flatMap(() => ['<diff-unavailable>']);
  }
  if (!shouldVerify(pushed, changed)) {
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
