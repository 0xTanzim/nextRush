/// <reference types="node" />
import { Worker } from 'node:worker_threads';

import type { RegisterRingMessage, WorkerControlMessage } from './worker-entry';

export interface WorkerLike {
  postMessage(value: unknown, transfer?: readonly ArrayBuffer[]): void;
  terminate(): Promise<number>;
  on(event: 'message', listener: (value: unknown) => void): unknown;
  on(event: 'error', listener: (err: Error) => void): unknown;
  on(event: 'exit', listener: (code: number) => void): unknown;
  unref?(): void;
}

export interface SupervisorOptions {
  readonly maxRestarts?: number;
  readonly restartWindowMs?: number;
  readonly baseBackoffMs?: number;
  readonly maxBackoffMs?: number;
  readonly heartbeatTimeoutMs?: number;
  readonly workerEntryUrl?: URL;
  readonly workerFactory?: () => WorkerLike;
  readonly onDegradeToInline?: (reason: string) => void;
  readonly onRestart?: (attempt: number) => void;
}

export interface SupervisorStatus {
  readonly mode: 'worker' | 'inline';
  readonly running: boolean;
  readonly restartCount: number;
  readonly degradedToInline: boolean;
  readonly lastHeartbeatMs: number;
}

interface PendingAck {
  readonly resolve: (value: Record<string, unknown>) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

const DEFAULT_MAX_RESTARTS = 3;
const DEFAULT_RESTART_WINDOW_MS = 5 * 60 * 1000;
const DEFAULT_BASE_BACKOFF_MS = 50;
const DEFAULT_MAX_BACKOFF_MS = 2000;
const DEFAULT_HEARTBEAT_TIMEOUT_MS = 10_000;

export class TelemetryWorkerSupervisor {
  private readonly maxRestarts: number;
  private readonly restartWindowMs: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly heartbeatTimeoutMs: number;
  private readonly workerFactory: () => WorkerLike;
  private readonly onDegradeToInline?: (reason: string) => void;
  private readonly onRestart?: (attempt: number) => void;

  private readonly registrations = new Map<number, RegisterRingMessage>();
  private readonly pendingAcks = new Map<number, PendingAck>();
  private readonly restartTimestamps: number[] = [];

  private worker: WorkerLike | undefined;
  private degradedToInline = false;
  private shuttingDown = false;
  private lastHeartbeatMs = 0;
  private nextRequestId = 1;
  private respawnTimer: ReturnType<typeof setTimeout> | undefined;
  private heartbeatTimer: ReturnType<typeof setInterval> | undefined;

  constructor(options: SupervisorOptions = {}) {
    this.maxRestarts = Math.max(0, options.maxRestarts ?? DEFAULT_MAX_RESTARTS);
    this.restartWindowMs = Math.max(100, options.restartWindowMs ?? DEFAULT_RESTART_WINDOW_MS);
    this.baseBackoffMs = Math.max(1, options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS);
    this.maxBackoffMs = Math.max(this.baseBackoffMs, options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS);
    this.heartbeatTimeoutMs = Math.max(100, options.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS);
    this.onDegradeToInline = options.onDegradeToInline;
    this.onRestart = options.onRestart;

    const entryUrl = options.workerEntryUrl ?? new URL('./worker-entry.js', import.meta.url);
    this.workerFactory =
      options.workerFactory ??
      (() => {
        const w = new Worker(entryUrl);
        w.unref();
        return w;
      });
  }

  start(): void {
    if (this.degradedToInline || this.shuttingDown || this.worker) {
      return;
    }
    this.spawnWorker();
    this.startHeartbeatMonitor();
  }

  registerRing(msg: RegisterRingMessage): void {
    this.registrations.set(msg.workerId, msg);
    if (!this.degradedToInline && this.worker) {
      this.worker.postMessage(msg);
    }
  }

  unregisterRing(workerId: number): void {
    this.registrations.delete(workerId);
    if (!this.degradedToInline && this.worker) {
      this.worker.postMessage({ type: 'unregister-ring', workerId } satisfies WorkerControlMessage);
    }
  }

  async flush(timeoutMs = 2000): Promise<{
    readonly flushed: boolean;
    readonly processed: number;
    readonly errors: readonly string[];
  }> {
    if (this.degradedToInline || !this.worker) {
      return { flushed: true, processed: 0, errors: [] };
    }
    const requestId = this.nextRequestId++;
    const ack = await this.sendWithAck(
      { type: 'flush', requestId, timeoutMs },
      requestId,
      timeoutMs,
    );
    if (!ack) {
      return { flushed: false, processed: 0, errors: [`Flush timed out after ${String(timeoutMs)}ms`] };
    }
    return {
      flushed: ack.flushed === true,
      processed: typeof ack.processed === 'number' ? ack.processed : 0,
      errors: Array.isArray(ack.errors) ? (ack.errors as string[]) : [],
    };
  }

  async shutdown(timeoutMs = 2500): Promise<void> {
    this.shuttingDown = true;
    if (this.respawnTimer !== undefined) {
      clearTimeout(this.respawnTimer);
      this.respawnTimer = undefined;
    }
    if (this.heartbeatTimer !== undefined) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
    }

    const activeWorker = this.worker;
    if (!activeWorker) {
      this.rejectAllPending();
      return;
    }

    const requestId = this.nextRequestId++;
    await this.sendWithAck({ type: 'shutdown', requestId, timeoutMs }, requestId, timeoutMs);

    this.worker = undefined;
    this.rejectAllPending();
    await activeWorker.terminate().catch(() => undefined);
  }

  status(): SupervisorStatus {
    return {
      mode: this.degradedToInline ? 'inline' : 'worker',
      running: this.worker !== undefined && !this.degradedToInline,
      restartCount: this.restartTimestamps.length,
      degradedToInline: this.degradedToInline,
      lastHeartbeatMs: this.lastHeartbeatMs,
    };
  }

  private spawnWorker(): void {
    const w = this.workerFactory();
    this.worker = w;
    this.lastHeartbeatMs = Date.now();

    w.on('message', (raw) => {
      if (!raw || typeof raw !== 'object') return;
      const msg = raw as Record<string, unknown>;
      if (msg.type === 'heartbeat') {
        this.lastHeartbeatMs = typeof msg.timestampMs === 'number' ? msg.timestampMs : Date.now();
        return;
      }
      if (typeof msg.requestId === 'number') {
        const pending = this.pendingAcks.get(msg.requestId);
        if (pending) {
          this.pendingAcks.delete(msg.requestId);
          clearTimeout(pending.timer);
          pending.resolve(msg);
        }
      }
    });

    w.on('error', () => {
      this.handleWorkerExit(-1);
    });

    w.on('exit', (code) => {
      this.handleWorkerExit(code);
    });

    for (const reg of this.registrations.values()) {
      w.postMessage(reg);
    }
  }

  private handleWorkerExit(code: number): void {
    if (this.shuttingDown || this.degradedToInline) {
      return;
    }
    if (!this.worker) {
      return;
    }
    this.worker = undefined;
    this.rejectAllPending();

    const now = Date.now();
    const cutoff = now - this.restartWindowMs;
    while (this.restartTimestamps.length > 0 && (this.restartTimestamps[0] ?? 0) < cutoff) {
      this.restartTimestamps.shift();
    }

    if (this.restartTimestamps.length >= this.maxRestarts) {
      this.degradedToInline = true;
      if (this.heartbeatTimer !== undefined) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = undefined;
      }
      this.onDegradeToInline?.(
        `Worker exited (code ${String(code)}) and exceeded ${String(this.maxRestarts)} restarts within ${String(this.restartWindowMs)}ms`,
      );
      return;
    }

    this.restartTimestamps.push(now);
    const attempt = this.restartTimestamps.length;
    const delayMs = Math.min(this.maxBackoffMs, this.baseBackoffMs * 2 ** (attempt - 1));

    this.respawnTimer = setTimeout(() => {
      this.respawnTimer = undefined;
      if (!this.shuttingDown && !this.degradedToInline) {
        this.onRestart?.(attempt);
        this.spawnWorker();
      }
    }, delayMs);

    if (typeof this.respawnTimer === 'object' && 'unref' in this.respawnTimer) {
      this.respawnTimer.unref();
    }
  }

  private startHeartbeatMonitor(): void {
    if (this.heartbeatTimer !== undefined) {
      return;
    }
    this.heartbeatTimer = setInterval(() => {
      if (this.shuttingDown || this.degradedToInline || !this.worker) {
        return;
      }
      if (Date.now() - this.lastHeartbeatMs > this.heartbeatTimeoutMs) {
        const stalled = this.worker;
        void stalled.terminate().catch(() => undefined);
        this.handleWorkerExit(-2);
      }
    }, Math.max(50, Math.floor(this.heartbeatTimeoutMs / 2)));

    if (typeof this.heartbeatTimer === 'object' && 'unref' in this.heartbeatTimer) {
      this.heartbeatTimer.unref();
    }
  }

  private sendWithAck(
    msg: WorkerControlMessage,
    requestId: number,
    timeoutMs: number,
  ): Promise<Record<string, unknown> | undefined> {
    const activeWorker = this.worker;
    if (!activeWorker) {
      return Promise.resolve(undefined);
    }

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingAcks.delete(requestId);
        resolve(undefined);
      }, timeoutMs);

      if (typeof timer === 'object' && 'unref' in timer) {
        timer.unref();
      }

      this.pendingAcks.set(requestId, { resolve, timer });
      try {
        activeWorker.postMessage(msg);
      } catch {
        this.pendingAcks.delete(requestId);
        clearTimeout(timer);
        resolve(undefined);
      }
    });
  }

  private rejectAllPending(): void {
    for (const [id, pending] of this.pendingAcks) {
      clearTimeout(pending.timer);
      pending.resolve({ timedOut: true });
      this.pendingAcks.delete(id);
    }
  }
}
