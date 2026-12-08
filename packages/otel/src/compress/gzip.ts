import type { TelemetryCompressor } from '../codec/types';

export const identityCompressor: TelemetryCompressor = {
  encoding: 'identity',
  compress(input: Uint8Array): Promise<Uint8Array> {
    return Promise.resolve(input);
  },
};

let cachedNodeGzip: ((input: Uint8Array) => Promise<Uint8Array>) | null | undefined;

function isEdgeEnvironment(): boolean {
  const g = globalThis as unknown as {
    readonly EdgeRuntime?: unknown;
    readonly WebSocketPair?: unknown;
    readonly navigator?: { readonly userAgent?: string };
  };
  if (g.EdgeRuntime !== undefined || g.WebSocketPair !== undefined) {
    return true;
  }
  return typeof g.navigator?.userAgent === 'string' && g.navigator.userAgent.includes('Cloudflare-Workers');
}

async function resolveNodeGzip(): Promise<((input: Uint8Array) => Promise<Uint8Array>) | null> {
  if (cachedNodeGzip !== undefined) return cachedNodeGzip;
  if (isEdgeEnvironment()) {
    cachedNodeGzip = null;
    return null;
  }
  try {
    const modName = 'node:zlib';
    const zlib = (await import(/* @vite-ignore */ modName)) as {
      gzip?: (buf: Uint8Array, cb: (err: Error | null, res: Uint8Array) => void) => void;
    };
    if (typeof zlib.gzip === 'function') {
      const fn = zlib.gzip;
      cachedNodeGzip = (buf: Uint8Array): Promise<Uint8Array> =>
        new Promise<Uint8Array>((resolve, reject) => {
          fn(buf, (err, res) => {
            if (err) reject(err);
            else resolve(res);
          });
        });
      return cachedNodeGzip;
    }
  } catch (err) {
    void err;
  }
  cachedNodeGzip = null;
  return null;
}

export async function compressWithStream(input: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream('gzip');
  const writer = stream.writable.getWriter();
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  const writePromise = writer.write(copy).then(() => writer.close());

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;

  const readLoop = (async (): Promise<void> => {
    for (let step = await reader.read(); !step.done; step = await reader.read()) {
      if (step.value.byteLength > 0) {
        chunks.push(step.value);
        totalLength += step.value.byteLength;
      }
    }
  })();

  try {
    await Promise.all([readLoop, writePromise]);
  } catch (err) {
    void writer.abort(err).catch(() => undefined);
    throw err;
  } finally {
    reader.releaseLock();
  }

  if (chunks.length === 1 && chunks[0] !== undefined) {
    return chunks[0];
  }
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export const gzipCompressor: TelemetryCompressor = {
  encoding: 'gzip',
  async compress(input: Uint8Array): Promise<Uint8Array> {
    const nodeGzip = await resolveNodeGzip();
    if (nodeGzip !== null) {
      return nodeGzip(input);
    }
    return compressWithStream(input);
  },
};
