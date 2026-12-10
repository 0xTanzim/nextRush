import { describe, expect, it } from 'vitest';
import { MAX_IPC_LOG_BYTES, runSubprocessIpc } from '../app-entry/subprocess-ipc.js';

describe('Atomic temp-file subprocess IPC & stdout/stderr isolation', () => {
  it('isolates multiline Unicode stdout/stderr noise and caps oversized buffers at 64 KiB', async () => {
    const script = `
      import { writeFileSync, renameSync } from 'node:fs';
      const out = process.env.NEXTRUSH_IPC_RESULT_FILE;
      console.log('noisy startup line\\nবাংলা ইউনিকোড 🚀');
      process.stdout.write('A'.repeat(90000));
      process.stderr.write('E'.repeat(90000));
      writeFileSync(out + '.tmp', JSON.stringify({ ok: true, value: 42 }));
      renameSync(out + '.tmp', out);
    `;
    const res = await runSubprocessIpc<{ ok: boolean; value: number }>({
      command: 'node',
      args: ['--input-type=module', '-e', script],
      cwd: process.cwd(),
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload).toEqual({ ok: true, value: 42 });
    expect(res.stdoutTruncated).toBe(true);
    expect(res.stderrTruncated).toBe(true);
    expect(Buffer.byteLength(res.stdout, 'utf8')).toBeLessThanOrEqual(MAX_IPC_LOG_BYTES);
    expect(Buffer.byteLength(res.stderr, 'utf8')).toBeLessThanOrEqual(MAX_IPC_LOG_BYTES);
  });

  it('returns structured NR_SUBPROCESS_CRASHED when child exits without writing IPC file', async () => {
    const res = await runSubprocessIpc({
      command: 'node',
      args: ['-e', 'console.log("poison"); console.error("fatal boom"); process.exit(2);'],
      cwd: process.cwd(),
    });

    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe('NR_SUBPROCESS_CRASHED');
    expect(res.exitCode).toBe(2);
    expect(res.stdout).toContain('poison');
    expect(res.stderr).toContain('fatal boom');
  });

  it('returns NR_SUBPROCESS_TIMEOUT and kills hanging child process', async () => {
    const res = await runSubprocessIpc({
      command: 'node',
      args: ['-e', 'setInterval(() => {}, 1000);'],
      cwd: process.cwd(),
      timeoutMs: 120,
    });

    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe('NR_SUBPROCESS_TIMEOUT');
    expect(res.error.status).toBe(504);
  });

  it('returns NR_SUBPROCESS_ABORTED when cancelled via AbortSignal', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 80);

    const res = await runSubprocessIpc({
      command: 'node',
      args: ['-e', 'setInterval(() => {}, 1000);'],
      cwd: process.cwd(),
      signal: controller.signal,
    });

    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe('NR_SUBPROCESS_ABORTED');
  });

  it('returns NR_RUNTIME_NOT_FOUND for missing executable', async () => {
    const res = await runSubprocessIpc({
      command: 'nextrush-nonexistent-runtime-binary-xyz',
      args: [],
      cwd: process.cwd(),
    });

    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe('NR_RUNTIME_NOT_FOUND');
  });

  it('handles concurrent IPC invocations safely without cross-talk', async () => {
    const runOne = (id: number) =>
      runSubprocessIpc<{ id: number }>({
        command: 'node',
        args: [
          '--input-type=module',
          '-e',
          `import { writeFileSync } from 'node:fs'; const f = process.env.NEXTRUSH_IPC_RESULT_FILE; writeFileSync(f, JSON.stringify({ id: ${String(id)} }));`,
        ],
        cwd: process.cwd(),
      });

    const results = await Promise.all([runOne(1), runOne(2), runOne(3), runOne(4)]);
    expect(results.map((r) => (r.ok ? r.payload.id : -1))).toEqual([1, 2, 3, 4]);
  });
});
