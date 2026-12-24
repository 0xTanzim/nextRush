import { describe, expect, it, vi } from 'vitest';
import { createContainer } from '../container.js';

class RejectingAsyncDisposer implements AsyncDisposable {
  async [Symbol.asyncDispose](): Promise<void> {
    await Promise.resolve();
    throw new Error('async dispose boom');
  }
}

describe('ArrayRequestScope[Symbol.dispose] async disposer rejection handling', () => {
  it('delivers async disposer rejections to onDisposalError and clears all slots', async () => {
    const onDisposalError = vi.fn<(error: Error) => void>();
    const container = createContainer();
    container.register(
      RejectingAsyncDisposer,
      { useClass: RejectingAsyncDisposer },
      { scope: 'request' },
    );
    const compiled = container.compile({ onDisposalError });
    const slotId = compiled.getSlotId(RejectingAsyncDisposer)!;
    const scope = compiled.createRequestScope();

    compiled.resolveInRequest(RejectingAsyncDisposer, scope);
    expect(scope.has(slotId)).toBe(true);

    scope[Symbol.dispose]();
    await new Promise((r) => setTimeout(r, 15));

    expect(onDisposalError).toHaveBeenCalledTimes(1);
    expect(onDisposalError.mock.calls[0]?.[0]).toBeInstanceOf(Error);
    expect(onDisposalError.mock.calls[0]?.[0]?.message).toBe('async dispose boom');
    expect(scope.has(slotId)).toBe(false);
    expect(scope.get(slotId)).toBeUndefined();
  });

  it('surfaces async disposer rejections via uncaughtException when onDisposalError is omitted and still clears all slots', async () => {
    const container = createContainer();
    container.register(
      RejectingAsyncDisposer,
      { useClass: RejectingAsyncDisposer },
      { scope: 'request' },
    );
    const compiled = container.compile();
    const slotId = compiled.getSlotId(RejectingAsyncDisposer)!;
    const scope = compiled.createRequestScope();

    compiled.resolveInRequest(RejectingAsyncDisposer, scope);
    expect(scope.has(slotId)).toBe(true);

    const uncaught: unknown[] = [];
    const onUncaught = (err: unknown) => {
      uncaught.push(err);
    };
    const unhandled: unknown[] = [];
    const onUnhandled = (err: unknown) => {
      unhandled.push(err);
    };
    process.on('uncaughtException', onUncaught);
    process.on('unhandledRejection', onUnhandled);
    try {
      scope[Symbol.dispose]();
      await new Promise((r) => setTimeout(r, 20));
    } finally {
      process.off('uncaughtException', onUncaught);
      process.off('unhandledRejection', onUnhandled);
    }

    expect(uncaught).toHaveLength(1);
    expect((uncaught[0] as Error).message).toBe('async dispose boom');
    expect(unhandled).toHaveLength(0);
    expect(scope.has(slotId)).toBe(false);
    expect(scope.get(slotId)).toBeUndefined();
  });

  it('runs an async disposer strictly once across concurrent dispose calls and marks the scope unavailable immediately', async () => {
    let disposeCalls = 0;
    let release!: () => void;
    const gate = new Promise<void>((res) => {
      release = res;
    });

    class SlowAsyncDisposer implements AsyncDisposable {
      async [Symbol.asyncDispose](): Promise<void> {
        disposeCalls += 1;
        await gate;
      }
    }

    const container = createContainer();
    container.register(SlowAsyncDisposer, { useClass: SlowAsyncDisposer }, { scope: 'request' });
    const compiled = container.compile();
    const slotId = compiled.getSlotId(SlowAsyncDisposer)!;
    const scope = compiled.createRequestScope();

    compiled.resolveInRequest(SlowAsyncDisposer, scope);
    expect(scope.has(slotId)).toBe(true);

    let firstSettled = false;
    let secondSettled = false;
    const first = scope[Symbol.asyncDispose]().then(() => {
      firstSettled = true;
    });
    const second = scope[Symbol.asyncDispose]().then(() => {
      secondSettled = true;
    });
    scope[Symbol.dispose]();
    const viaContainer = compiled.disposeRequestScope(scope);

    expect(disposeCalls).toBe(1);
    expect(viaContainer).toBeInstanceOf(Promise);
    expect(() => compiled.resolveInRequest(SlowAsyncDisposer, scope)).toThrow(
      /already been disposed/,
    );
    expect(firstSettled).toBe(false);
    expect(secondSettled).toBe(false);

    release();
    await Promise.all([first, second, viaContainer]);

    expect(disposeCalls).toBe(1);
    expect(firstSettled).toBe(true);
    expect(secondSettled).toBe(true);
    expect(scope.has(slotId)).toBe(false);
  });
});
