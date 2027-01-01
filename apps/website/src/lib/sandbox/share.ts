import type { SandboxHttpMethod, SandboxProject, SandboxTrack } from './contracts';

const HASH_PREFIX = '#v1=';
const MAX_DECODED_BYTES = 64 * 1024;
const VALID_METHODS = new Set<SandboxHttpMethod>([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
]);

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function readStreamBounded(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function encodeShareHash(project: SandboxProject): Promise<string> {
  const json = JSON.stringify(project);
  const encoded = new TextEncoder().encode(json);
  if (encoded.byteLength > MAX_DECODED_BYTES) {
    throw new Error('Project exceeds 64 KB URL share limit.');
  }
  const cs = new CompressionStream('deflate-raw');
  const readPromise = readStreamBounded(cs.readable, MAX_DECODED_BYTES);
  const writer = cs.writable.getWriter();
  await writer.write(encoded);
  await writer.close();
  const compressed = await readPromise;
  if (!compressed) {
    throw new Error('Compressed payload exceeds share limit.');
  }
  return `${HASH_PREFIX}${toBase64Url(compressed)}`;
}

function isValidProject(value: unknown): value is SandboxProject {
  if (typeof value !== 'object' || value === null) return false;
  const p = value as Record<string, unknown>;
  if (p.version !== 1) return false;
  const track = p.track as SandboxTrack;
  if (track !== 'functional' && track !== 'class') return false;
  if (typeof p.entry !== 'string' || p.entry.length === 0) return false;
  if (typeof p.files !== 'object' || p.files === null || Array.isArray(p.files)) return false;
  const files = p.files as Record<string, unknown>;
  if (typeof files[p.entry] !== 'string') return false;
  if (typeof p.request !== 'object' || p.request === null) return false;
  const req = p.request as Record<string, unknown>;
  if (!VALID_METHODS.has(req.method as SandboxHttpMethod)) return false;
  if (typeof req.path !== 'string') return false;
  if (typeof req.headers !== 'object' || req.headers === null || Array.isArray(req.headers)) {
    return false;
  }
  if (req.body !== undefined && typeof req.body !== 'string') return false;
  return true;
}

export async function decodeShareHash(hash: string): Promise<SandboxProject | null> {
  if (!hash.startsWith(HASH_PREFIX)) return null;
  const raw = fromBase64Url(hash.slice(HASH_PREFIX.length));
  if (!raw) return null;

  try {
    const ds = new DecompressionStream('deflate-raw');
    const readPromise = readStreamBounded(ds.readable, MAX_DECODED_BYTES);
    const writer = ds.writable.getWriter();
    await writer.write(raw as Uint8Array<ArrayBuffer>);
    await writer.close();
    const bytes = await readPromise;
    if (!bytes) return null;
    const text = new TextDecoder().decode(bytes);
    const parsed: unknown = JSON.parse(text);
    return isValidProject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
