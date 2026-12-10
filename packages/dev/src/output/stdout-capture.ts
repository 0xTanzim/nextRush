import { format } from 'node:util';

export interface CapturedRun<T> {
  readonly value: T;
  readonly lines: readonly string[];
}

type WriteFn = typeof process.stdout.write;

export async function captureStdoutLines<T>(run: () => T | Promise<T>): Promise<CapturedRun<T>> {
  const chunks: string[] = [];
  const sink = (...args: unknown[]): void => {
    chunks.push(`${format(...args)}\n`);
  };
  /* oxlint-disable typescript/unbound-method -- restoring the exact original function identity requires the unbound references */
  const originalLog = console.log;
  const originalInfo = console.info;
  const originalDebug = console.debug;
  const originalWrite: WriteFn = process.stdout.write;
  /* oxlint-enable typescript/unbound-method */

  console.log = sink;
  console.info = sink;
  console.debug = sink;
  process.stdout.write = (chunk: string | Uint8Array): boolean => {
    chunks.push(typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk));
    return true;
  };

  try {
    const value = await run();
    return { value, lines: splitLines(chunks.join('')) };
  } finally {
    console.log = originalLog;
    console.info = originalInfo;
    console.debug = originalDebug;
    process.stdout.write = originalWrite;
  }
}

function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}
