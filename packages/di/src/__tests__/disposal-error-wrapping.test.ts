import { describe, expect, it, vi } from 'vitest';
import { createContainer } from '../container.js';
import type { OnRequestEnd } from '../types.js';

class StringThrowDisposer implements Disposable {
  [Symbol.dispose](): void {
    throw 'dispose string boom';
  }
}

class ObjectThrowDisposer implements Disposable {
  [Symbol.dispose](): void {
    throw { message: 'object boom', status: 418 };
  }
}

const SENTINEL = new Error('sentinel dispose failure');

class ErrorThrowDisposer implements Disposable {
  [Symbol.dispose](): void {
    throw SENTINEL;
  }
}

class AsyncStringThrowDisposer implements AsyncDisposable {
  [Symbol.asyncDispose](): Promise<void> {
    return Promise.reject('async dispose string boom');
  }
}

class HostileThenDisposer implements OnRequestEnd {
  onRequestEnd(): Promise<void> {
    return {
      get then(): unknown {
        throw new Error('then getter boom');
      },
    } as never;
  }
}

describe('disposal error wrapping converts thrown values to plain Errors without metadata copying', () => {
  it('wraps a thrown string from a sync disposer into an Error carrying the string message', () => {
    const captured: Error[] = [];
    const container = createContainer();
    container.register(StringThrowDisposer, { useClass: StringThrowDisposer }, { scope: 'request' });
    const compiled = container.compile({
      onDisposalError: (err: Error) => {
        captured.push(err);
      },
    });
    const scope = compiled.createRequestScope();
    compiled.resolveInRequest(StringThrowDisposer, scope);
    scope[Symbol.dispose]();
    expect(captured).toHaveLength(1);
    expect(captured[0]).toBeInstanceOf(Error);
    expect(captured[0]?.message).toBe('dispose string boom');
  });

  it('wraps a thrown plain object without copying status or cause onto the Error', () => {
    const captured: Error[] = [];
    const container = createContainer();
    container.register(ObjectThrowDisposer, { useClass: ObjectThrowDisposer }, { scope: 'request' });
    const compiled = container.compile({
      onDisposalError: (err: Error) => {
        captured.push(err);
      },
    });
    const scope = compiled.createRequestScope();
    compiled.resolveInRequest(ObjectThrowDisposer, scope);
    scope[Symbol.dispose]();
    expect(captured).toHaveLength(1);
    const err = captured[0] as Error & { status?: unknown; cause?: unknown };
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe('[object Object]');
    expect(err.status).toBeUndefined();
    expect(err.cause).toBeUndefined();
  });

  it('passes a thrown Error instance through by identity', () => {
    const captured: Error[] = [];
    const container = createContainer();
    container.register(ErrorThrowDisposer, { useClass: ErrorThrowDisposer }, { scope: 'request' });
    const compiled = container.compile({
      onDisposalError: (err: Error) => {
        captured.push(err);
      },
    });
    const scope = compiled.createRequestScope();
    compiled.resolveInRequest(ErrorThrowDisposer, scope);
    scope[Symbol.dispose]();
    expect(captured).toHaveLength(1);
    expect(captured[0]).toBe(SENTINEL);
  });

  it('reports a hostile then getter returned from a disposer instead of treating disposal as complete', () => {
    const captured: Error[] = [];
    const container = createContainer();
    container.register(HostileThenDisposer, { useClass: HostileThenDisposer }, { scope: 'request' });
    const compiled = container.compile({
      onDisposalError: (err: Error) => {
        captured.push(err);
      },
    });
    const scope = compiled.createRequestScope();
    compiled.resolveInRequest(HostileThenDisposer, scope);
    scope[Symbol.dispose]();
    expect(captured).toHaveLength(1);
    expect(captured[0]).toBeInstanceOf(Error);
    expect(captured[0]?.message).toContain('then getter boom');
  });

  it('wraps a rejected string from an async disposer into an Error carrying the string message', async () => {
    const onDisposalError = vi.fn<(err: Error) => void>();
    const container = createContainer();
    container.register(AsyncStringThrowDisposer, { useClass: AsyncStringThrowDisposer }, { scope: 'request' });
    const compiled = container.compile({ onDisposalError });
    const scope = compiled.createRequestScope();
    compiled.resolveInRequest(AsyncStringThrowDisposer, scope);
    await compiled.disposeRequestScope(scope);
    expect(onDisposalError).toHaveBeenCalledTimes(1);
    const err = onDisposalError.mock.calls[0]?.[0];
    expect(err).toBeInstanceOf(Error);
    expect(err?.message).toBe('async dispose string boom');
  });
});
