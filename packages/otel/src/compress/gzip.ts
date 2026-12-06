import type { TelemetryCompressor } from '../codec/types';

export const identityCompressor: TelemetryCompressor = {
  encoding: 'identity',
  compress(input: Uint8Array): Promise<Uint8Array> {
    return Promise.resolve(input);
  },
};

export const gzipCompressor: TelemetryCompressor = {
  encoding: 'gzip',
  async compress(input: Uint8Array): Promise<Uint8Array> {
    const stream = new CompressionStream('gzip');
    const writer = stream.writable.getWriter();
    const copy = new Uint8Array(input.byteLength);
    copy.set(input);
    const writePromise = writer.write(copy).then(() => writer.close());

    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    let totalLength = 0;

    for (let step = await reader.read(); !step.done; step = await reader.read()) {
      if (step.value.byteLength > 0) {
        chunks.push(step.value);
        totalLength += step.value.byteLength;
      }
    }

    await writePromise;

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
  },
};
