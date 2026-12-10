import { TelemetryError } from '../core/errors';

export type SlabOwnershipState = 'UNALLOCATED' | 'OWNED' | 'BORROWED' | 'TRANSFERRED' | 'RELEASED';

export const TRANSFERABLE_THRESHOLD_BYTES = 32 * 1024;

export interface SlabPoolOptions {
  readonly maxItems?: number;
  readonly maxBytes?: number;
  readonly slabBytes?: number;
  readonly zeroOnRelease?: boolean;
  readonly devChecks?: boolean;
}

export interface SlabPoolStats {
  readonly activeItems: number;
  readonly activeBytes: number;
  readonly pooledFreeItems: number;
  readonly maxItems: number;
  readonly maxBytes: number;
}

export interface MessagePortLike {
  postMessage(value: unknown, transfer?: readonly ArrayBuffer[]): void;
}

export class SlabLease {
  readonly id: number;
  readonly generation: number;
  readonly capacity: number;

  private _state: SlabOwnershipState = 'OWNED';
  private readonly buffer: Uint8Array;
  private readonly onRelease: (lease: SlabLease, buffer: Uint8Array) => void;
  private readonly onTransfer: (lease: SlabLease) => void;
  private readonly zeroOnRelease: boolean;
  private readonly devChecks: boolean;

  constructor(
    id: number,
    generation: number,
    buffer: Uint8Array,
    zeroOnRelease: boolean,
    devChecks: boolean,
    onRelease: (lease: SlabLease, buffer: Uint8Array) => void,
    onTransfer: (lease: SlabLease) => void,
  ) {
    this.id = id;
    this.generation = generation;
    this.capacity = buffer.byteLength;
    this.buffer = buffer;
    this.zeroOnRelease = zeroOnRelease;
    this.devChecks = devChecks;
    this.onRelease = onRelease;
    this.onTransfer = onTransfer;
  }

  get state(): SlabOwnershipState {
    return this._state;
  }

  borrow(length = this.capacity): Uint8Array {
    if (this._state === 'RELEASED') {
      throw new TelemetryError(
        'SLAB_USE_AFTER_RELEASE',
        `SLAB_USE_AFTER_RELEASE: slab #${String(this.id)} gen ${String(this.generation)} already released`,
      );
    }
    if (this._state === 'TRANSFERRED') {
      throw new TelemetryError(
        'SLAB_USE_AFTER_TRANSFER',
        `SLAB_USE_AFTER_TRANSFER: slab #${String(this.id)} gen ${String(this.generation)} was transferred`,
      );
    }
    if (length < 0 || length > this.capacity) {
      // ax-allow: web-spec
      throw new RangeError(
        `Slab borrow length ${String(length)} out of range [0, ${String(this.capacity)}]`,
      );
    }
    this._state = 'BORROWED';
    return this.buffer.subarray(0, length);
  }

  markTransferred(): ArrayBuffer {
    if (this._state === 'RELEASED') {
      throw new TelemetryError(
        'SLAB_TRANSFER_AFTER_RELEASE',
        `SLAB_TRANSFER_AFTER_RELEASE: slab #${String(this.id)} already released`,
      );
    }
    if (this._state === 'TRANSFERRED') {
      throw new TelemetryError(
        'SLAB_DOUBLE_TRANSFER',
        `SLAB_DOUBLE_TRANSFER: slab #${String(this.id)} already transferred`,
      );
    }
    if (!(this.buffer.buffer instanceof ArrayBuffer)) {
      // ax-allow: web-spec
      throw new TypeError('Slab backing buffer is not a transferable ArrayBuffer');
    }
    this._state = 'TRANSFERRED';
    this.onTransfer(this);
    return this.buffer.buffer;
  }

  release(): void {
    if (this._state === 'RELEASED') {
      if (this.devChecks) {
        throw new TelemetryError(
          'SLAB_DOUBLE_RELEASE',
          `SLAB_DOUBLE_RELEASE: slab #${String(this.id)} gen ${String(this.generation)} released twice`,
        );
      }
      return;
    }
    if (this._state === 'TRANSFERRED') {
      if (this.devChecks) {
        throw new TelemetryError(
          'SLAB_RELEASE_AFTER_TRANSFER',
          `SLAB_RELEASE_AFTER_TRANSFER: slab #${String(this.id)} was transferred`,
        );
      }
      return;
    }
    if (this.zeroOnRelease) {
      this.buffer.fill(0);
    }
    this._state = 'RELEASED';
    this.onRelease(this, this.buffer);
  }
}

export class BoundedSlabPool {
  readonly maxItems: number;
  readonly maxBytes: number;
  readonly slabBytes: number;

  private readonly zeroOnRelease: boolean;
  private readonly devChecks: boolean;
  private readonly freeList: Uint8Array[] = [];
  private activeItems = 0;
  private activeBytes = 0;
  private nextId = 1;
  private generation = 1;

  constructor(options: SlabPoolOptions = {}) {
    this.maxItems = Math.max(1, options.maxItems ?? 64);
    this.slabBytes = Math.max(256, options.slabBytes ?? 64 * 1024);
    this.maxBytes = Math.max(this.slabBytes, options.maxBytes ?? 4 * 1024 * 1024);
    this.zeroOnRelease = options.zeroOnRelease ?? false;
    this.devChecks = options.devChecks ?? true;
  }

  tryAcquire(minBytes = this.slabBytes): SlabLease | undefined {
    const requestedBytes = Math.max(minBytes, this.slabBytes);
    if (this.activeItems + 1 > this.maxItems || this.activeBytes + requestedBytes > this.maxBytes) {
      return undefined;
    }

    let buf: Uint8Array | undefined;
    if (requestedBytes === this.slabBytes && this.freeList.length > 0) {
      buf = this.freeList.pop();
    }
    buf ??= new Uint8Array(requestedBytes);

    this.activeItems++;
    this.activeBytes += buf.byteLength;
    const id = this.nextId++;
    const gen = this.generation++;

    return new SlabLease(
      id,
      gen,
      buf,
      this.zeroOnRelease,
      this.devChecks,
      (lease, releasedBuf) => {
        this.activeItems = Math.max(0, this.activeItems - 1);
        this.activeBytes = Math.max(0, this.activeBytes - lease.capacity);
        if (
          releasedBuf.byteLength === this.slabBytes &&
          this.freeList.length < this.maxItems
        ) {
          this.freeList.push(releasedBuf);
        }
      },
      (lease) => {
        this.activeItems = Math.max(0, this.activeItems - 1);
        this.activeBytes = Math.max(0, this.activeBytes - lease.capacity);
      },
    );
  }

  acquire(minBytes = this.slabBytes): SlabLease {
    const lease = this.tryAcquire(minBytes);
    if (!lease) {
      // ax-allow: web-spec
      throw new RangeError(
        `BoundedSlabPool exhausted: activeItems=${String(this.activeItems)}/${String(this.maxItems)}, activeBytes=${String(this.activeBytes)}/${String(this.maxBytes)}`,
      );
    }
    return lease;
  }

  stats(): SlabPoolStats {
    return {
      activeItems: this.activeItems,
      activeBytes: this.activeBytes,
      pooledFreeItems: this.freeList.length,
      maxItems: this.maxItems,
      maxBytes: this.maxBytes,
    };
  }

  clear(): void {
    this.freeList.length = 0;
  }
}

export function postPayloadWithTransfer(
  port: MessagePortLike,
  payload: Uint8Array,
  meta: Readonly<Record<string, unknown>> = {},
  lease?: SlabLease,
): boolean {
  if (payload.byteLength > TRANSFERABLE_THRESHOLD_BYTES) {
    if (
      lease &&
      payload.byteOffset === 0 &&
      payload.byteLength === payload.buffer.byteLength &&
      payload.buffer instanceof ArrayBuffer
    ) {
      const ab = lease.markTransferred();
      port.postMessage({ ...meta, payload }, [ab]);
      return true;
    }

    const standalone = new Uint8Array(payload.byteLength);
    standalone.set(payload);
    lease?.release();
    port.postMessage({ ...meta, payload: standalone }, [standalone.buffer]);
    return true;
  }

  port.postMessage({ ...meta, payload });
  lease?.release();
  return false;
}
