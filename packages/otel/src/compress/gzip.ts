import type { TelemetryCompressor } from '../codec/types';

export const identityCompressor: TelemetryCompressor = {
  encoding: 'identity',
  compress(input: Uint8Array): Promise<Uint8Array> {
    return Promise.resolve(input);
  },
};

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
  compress(input: Uint8Array): Promise<Uint8Array> {
    return compressWithStream(input);
  },
};
