/* oxlint-disable typescript/unbound-method -- asserting the exact original sink identity after restore */
import { afterEach, describe, expect, it } from 'vitest';
import { captureStdoutLines } from '../output/stdout-capture.js';

describe('captureStdoutLines', () => {
  const originalLog = console.log;
  const originalWrite = process.stdout.write;

  afterEach(() => {
    console.log = originalLog;
    process.stdout.write = originalWrite;
  });

  it('collects console.log and direct stdout writes as lines and restores both sinks', async () => {
    const result = await captureStdoutLines(() => {
      console.log('debug text');
      process.stdout.write('partial ');
      process.stdout.write('line\n');
      return 42;
    });

    expect(result.value).toBe(42);
    expect(result.lines).toEqual(['debug text', 'partial line']);
    expect(console.log).toBe(originalLog);
    expect(process.stdout.write).toBe(originalWrite);
  });

  it('keeps user output away from the real stdout sink', async () => {
    const realSink: string[] = [];
    process.stdout.write = (chunk: string | Uint8Array): boolean => {
      realSink.push(String(chunk));
      return true;
    };

    await captureStdoutLines(() => {
      console.log('must not leak');
    });

    expect(realSink.some((chunk) => chunk.includes('must not leak'))).toBe(false);
  });

  it('restores sinks and rethrows the original error when the callback throws', async () => {
    const boom = new Error('import failed');
    await expect(
      captureStdoutLines(() => {
        console.log('before failure');
        throw boom;
      }),
    ).rejects.toBe(boom);
    expect(console.log).toBe(originalLog);
    expect(process.stdout.write).toBe(originalWrite);
  });

  it('awaits async callbacks and keeps lines emitted before the await', async () => {
    const result = await captureStdoutLines(async () => {
      console.log('first');
      await Promise.resolve();
      console.log('second');
      return 'done';
    });
    expect(result.value).toBe('done');
    expect(result.lines).toEqual(['first', 'second']);
  });
});
