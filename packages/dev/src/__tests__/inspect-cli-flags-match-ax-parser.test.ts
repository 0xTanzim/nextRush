import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseAxArgs } from '../commands/ax-args.js';
import { axHelp, runAxCommand } from '../commands/ax-commands.js';
import { inspectHelp } from '../commands/inspect.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

function captureStdout(run: () => void): string {
  const chunks: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    chunks.push(args.map(String).join(' '));
  });
  run();
  return chunks.join('\n');
}

function longFlags(text: string): string[] {
  return [...new Set(text.match(/--[a-z0-9-]+/g) ?? [])].filter((flag) => flag !== '--help');
}

describe('nextrush inspect flags match the live AX parser', () => {
  it('accepts every long flag printed by inspect --help', () => {
    const help = captureStdout(() => {
      inspectHelp();
    });
    const flags = longFlags(help);
    expect(flags).toEqual(expect.arrayContaining(['--json', '--mermaid', '--check', '--ir', '--strict', '--plain']));
    for (const flag of flags) {
      if (flag === '--check') continue;
      const parsed = parseAxArgs([flag]);
      expect('schema' in parsed, `${flag} must be a live AX inspect flag`).toBe(false);
    }
  });

  it('accepts every long flag printed by inspect AX usage', () => {
    const help = captureStdout(() => {
      axHelp('inspect');
    });
    const flags = longFlags(help);
    expect(flags).toEqual(expect.arrayContaining(['--json', '--mermaid', '--check', '--ir', '--strict', '--plain']));
    for (const flag of flags) {
      if (flag === '--check') continue;
      const parsed = parseAxArgs([flag]);
      expect('schema' in parsed, `${flag} must be a live AX inspect flag`).toBe(false);
    }
  });

  it('does not reject documented inspect --check as an unknown option', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nr-inspect-check-'));
    tempDirs.push(dir);
    const result = await runAxCommand('inspect', ['--check'], dir);
    expect(result.text).not.toContain('Unknown option --check');
    const envelope = JSON.parse(result.text) as { error?: { message?: string } };
    expect(envelope.error?.message ?? '').not.toBe('Unknown option --check');
  });

  it('still rejects --check on non-inspect AX commands', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nr-routes-check-'));
    tempDirs.push(dir);
    const result = await runAxCommand('routes', ['--check'], dir);
    expect(result.text).toContain('Unknown option --check');
  });
});
