import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseAxArgs } from '../commands/ax-args.js';
import { runAxCommand } from '../commands/ax-commands.js';
import { diffSnapshotFiles } from '../commands/snapshot-diff.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nextrush-dev-v3-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('@nextrush/dev CLI v3 parity', () => {
  it('parses short aliases (-X, -H, -d) and v3 request/context flags', () => {
    const parsed = parseAxArgs([
      '/users',
      '-X',
      'POST',
      '-H',
      'x-api-key: secret',
      '-d',
      '@payload.json',
      '--explain',
      '--compact',
      '--show-secrets',
      '--max-body-bytes',
      '4096',
      '--max-events',
      '10',
      '--timeout',
      '5000',
      '--route',
      'POST /users',
      '--module',
      'users',
      '--error-code',
      'NR_VALIDATION_FAILED',
      '--max-tokens',
      '200',
    ]);
    expect('schema' in parsed).toBe(false);
    if ('schema' in parsed) return;
    expect(parsed.method).toBe('POST');
    expect(parsed.headers['x-api-key']).toBe('secret');
    expect(parsed.body).toBe('@payload.json');
    expect(parsed.explain).toBe(true);
    expect(parsed.compact).toBe(true);
    expect(parsed.showSecrets).toBe(true);
    expect(parsed.maxBodyBytes).toBe(4096);
    expect(parsed.maxEvents).toBe(10);
    expect(parsed.timeoutMs).toBe(5000);
    expect(parsed.route).toBe('POST /users');
    expect(parsed.module).toBe('users');
    expect(parsed.errorCode).toBe('NR_VALIDATION_FAILED');
    expect(parsed.maxTokens).toBe(200);
  });

  it('diffs split apiHash, topologyHash, securityHash, and modelHash in snapshot diff', () => {
    const dir = makeTempDir();
    const beforePath = join(dir, 'before.json');
    const afterPath = join(dir, 'after.json');
    const sha = (c: string): string => c.repeat(64);
    writeFileSync(
      beforePath,
      JSON.stringify({
        model: {
          hashes: {
            hashAlgorithm: 'sha256',
            apiHash: sha('1'),
            topologyHash: sha('2'),
            securityHash: sha('3'),
            modelHash: sha('4'),
            semanticHash: sha('5'),
            planHash: sha('6'),
          },
          routes: [{ method: 'GET', path: '/health' }],
          mounts: [],
          middleware: [{ name: 'logger' }],
        },
      }),
    );
    writeFileSync(
      afterPath,
      JSON.stringify({
        model: {
          hashes: {
            hashAlgorithm: 'sha256',
            apiHash: sha('1'),
            topologyHash: sha('7'),
            securityHash: sha('3'),
            modelHash: sha('8'),
            semanticHash: sha('5'),
            planHash: sha('6'),
          },
          routes: [{ method: 'GET', path: '/health' }],
          mounts: [],
          middleware: [{ name: 'logger' }, { name: 'timing' }],
        },
      }),
    );

    const out = diffSnapshotFiles(beforePath, afterPath, dir);
    expect(out.exitCode).toBe(0);
    expect(out.envelope.ok).toBe(true);
    if (!out.envelope.ok) return;
    const data = out.envelope.data as {
      hashes?: { apiChanged: boolean; topologyChanged: boolean; securityChanged: boolean; modelChanged: boolean };
    };
    expect(data.hashes?.apiChanged).toBe(false);
    expect(data.hashes?.topologyChanged).toBe(true);
    expect(data.hashes?.securityChanged).toBe(false);
    expect(data.hashes?.modelChanged).toBe(true);
  });

  it('resolves offline NR_* error codes and llms.txt topics in nextrush docs', async () => {
    const repoRoot = join(import.meta.dirname, '..', '..', '..', '..');
    const errRes = await runAxCommand('docs', ['VALIDATION_ERROR'], repoRoot);
    expect(errRes.exitCode).toBe(0);
    const errEnv = JSON.parse(errRes.text) as { ok: boolean; data?: { kind?: string; code?: string } };
    expect(errEnv.ok).toBe(true);
    expect(errEnv.data?.kind).toBe('error');

    const topicRes = await runAxCommand('docs', ['createApp'], repoRoot);
    expect(topicRes.exitCode).toBe(0);
    const topicEnv = JSON.parse(topicRes.text) as { ok: boolean; data?: { kind?: string; matches?: string[] } };
    expect(topicEnv.ok).toBe(true);
    expect(topicEnv.data?.kind).toBe('topic');
    expect((topicEnv.data?.matches?.length ?? 0)).toBeGreaterThan(0);
  });
});
