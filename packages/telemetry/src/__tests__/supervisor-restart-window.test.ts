import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TelemetryWorkerSupervisor, type WorkerLike } from '../worker/supervisor';

function createFakeWorker(): EventEmitter & WorkerLike {
  const w = new EventEmitter() as EventEmitter & WorkerLike;
  w.postMessage = () => {};
  w.terminate = async () => 0;
  return w;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('TelemetryWorkerSupervisor restart window pruning', () => {
  it('prunes expired restart timestamps outside restartWindowMs and degrades only when within window', async () => {
    vi.useFakeTimers();
    const workers: Array<EventEmitter & WorkerLike> = [];
    let degradedReason: string | undefined;

    const supervisor = new TelemetryWorkerSupervisor({
      maxRestarts: 2,
      restartWindowMs: 200,
      baseBackoffMs: 10,
      maxBackoffMs: 20,
      heartbeatTimeoutMs: 10_000,
      workerFactory: () => {
        const w = createFakeWorker();
        workers.push(w);
        return w;
      },
      onDegradeToInline: (reason) => {
        degradedReason = reason;
      },
    });

    supervisor.start();
    expect(workers).toHaveLength(1);

    workers[0]!.emit('exit', 1);
    expect(supervisor.status().restartCount).toBe(1);
    await vi.advanceTimersByTimeAsync(15);
    expect(workers).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(250);
    workers[1]!.emit('exit', 1);
    expect(degradedReason).toBeUndefined();
    expect(supervisor.status().degradedToInline).toBe(false);
    expect(supervisor.status().restartCount).toBe(1);

    await vi.advanceTimersByTimeAsync(15);
    expect(workers).toHaveLength(3);

    workers[2]!.emit('exit', 1);
    expect(supervisor.status().restartCount).toBe(2);
    await vi.advanceTimersByTimeAsync(25);
    expect(workers).toHaveLength(4);

    workers[3]!.emit('exit', 1);
    expect(supervisor.status().degradedToInline).toBe(true);
    expect(degradedReason).toContain('exceeded 2 restarts');

    await supervisor.shutdown(100);
  });
});
