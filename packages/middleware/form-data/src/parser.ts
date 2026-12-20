import {
  DEFAULT_MAX_BODY_SIZE,
  DEFAULT_MAX_FIELD_NAME_SIZE,
  DEFAULT_MAX_FIELD_SIZE,
  DEFAULT_MAX_FIELDS,
  DEFAULT_MAX_FILE_SIZE,
  DEFAULT_MAX_FILES,
  DEFAULT_MAX_HEADER_PAIRS,
  DEFAULT_MAX_PARTS,
  FORBIDDEN_KEYS,
  MAX_BOUNDARY_LENGTH,
} from './constants.js';
import { Errors } from './errors.js';
import { BoundaryScanner } from './scanner.js';
import {
  HANDLE_BUFFER,
  MemoryStorage,
  type BufferCapableStorage,
} from './storage/memory.js';
import type { FormDataOptions, StorageResult, StorageStrategy, UploadedFile } from './types.js';

/**
 * Prototype for the per-request parsed-fields container.
 *
 * `Object.create(null)` satisfies the same prototype-pollution requirement —
 * `Object.prototype` unreachable, so a field named `__proto__` binds as an
 * own key — but it additionally puts the object into V8 dictionary mode,
 * where property loads cannot be inline-cached. Deriving from a
 * null-prototype base instead keeps fast properties with identical safety.
 *
 * Carries its own copy rather than depending on `@nextrush/runtime`: no
 * `@nextrush/middleware/*` package currently depends on `runtime`, and one
 * leaf constant does not justify adding that edge.
 *
 * @see docs/adr/request-data/ADR-0021-fast-property-request-containers.md
 */
const NULL_PROTO: object = Object.freeze(Object.create(null) as object);
import { isAllowedType, parseLimit, sanitizeFilename } from './utils/index.js';
import { readStreamBounded } from '@nextrush/shared/text';

export interface ParsedResult {
  files: UploadedFile[];
  fields: Record<string, string>;
}

export interface ResolvedLimits {
  maxFileSize: number;
  maxFiles: number;
  maxFields: number;
  maxParts: number;
  maxFieldNameSize: number;
  maxFieldSize: number;
  maxHeaderPairs: number;
  maxBodySize: number;
}

export interface PrecompiledFormDataOptions {
  readonly storage: StorageStrategy;
  readonly limits: ResolvedLimits;
  readonly allowedTypes: string[] | undefined;
  readonly abortOnError: boolean;
}

export const SHARED_MEMORY_STORAGE = new MemoryStorage();

const decoder = new TextDecoder();
const encoder = new TextEncoder();

export function precompileFormDataOptions(options: FormDataOptions = {}): PrecompiledFormDataOptions {
  return {
    storage: options.storage ?? SHARED_MEMORY_STORAGE,
    limits: resolveLimits(options),
    allowedTypes: options.allowedTypes,
    abortOnError: options.abortOnError !== false,
  };
}

/**
 * Parse a multipart/form-data request body from a ReadableStream.
 *
 * @param body - The request body as a ReadableStream or Uint8Array
 * @param boundary - The boundary string from the Content-Type header
 * @param options - FormData parsing configuration
 * @returns Parsed files and fields
 */
export async function parseMultipart(
  body: ReadableStream<Uint8Array> | Uint8Array,
  boundary: string,
  options: FormDataOptions = {},
  precompiled?: PrecompiledFormDataOptions
): Promise<ParsedResult> {
  const storage = precompiled ? precompiled.storage : (options.storage ?? SHARED_MEMORY_STORAGE);
  const limits = precompiled ? precompiled.limits : resolveLimits(options);
  const allowedTypes = precompiled ? precompiled.allowedTypes : options.allowedTypes;
  const abortOnError = precompiled ? precompiled.abortOnError : options.abortOnError !== false;

  // RFC 2046 Section 5.1.1: boundary must not exceed 70 characters
  if (boundary.length > MAX_BOUNDARY_LENGTH) {
    throw Errors.parseError(
      `Boundary exceeds RFC 2046 maximum of ${String(MAX_BOUNDARY_LENGTH)} characters`
    );
  }

  const files: UploadedFile[] = [];
  const fields: Record<string, string> = Object.create(NULL_PROTO) as Record<string, string>;
  const storageResults: StorageResult[] = [];

  let fileCount = 0;
  let fieldCount = 0;
  let partCount = 0;

  const data = body instanceof Uint8Array ? body : await streamToUint8Array(body, limits.maxBodySize);

  const scanner = new BoundaryScanner(boundary);

  const firstBoundary = scanner.firstPattern;
  const firstIdx = findBytes(data, firstBoundary, 0);

  if (firstIdx === -1) {
    throw Errors.parseError('No boundary found in request body');
  }

  let cursor = firstIdx + firstBoundary.length;

  if (cursor + 1 < data.length && data[cursor] === 0x2d && data[cursor + 1] === 0x2d) {
    return { files, fields };
  }

  if (cursor + 1 < data.length && data[cursor] === 0x0d && data[cursor + 1] === 0x0a) {
    cursor += 2;
  }

  try {
    while (cursor < data.length) {
    partCount++;
    if (partCount > limits.maxParts) {
      if (abortOnError) {
        await cleanupOnError(storageResults, storage);
        throw Errors.partsLimitExceeded(limits.maxParts);
      }
      break;
    }

    const headerEnd = findDoubleCrlf(data, cursor);
    if (headerEnd === -1) {
      throw Errors.parseError('Malformed part: missing header terminator');
    }

    const headerBytes = data.subarray(cursor, headerEnd);
    const partHeaders = parsePartHeaders(headerBytes, limits.maxHeaderPairs);
    cursor = headerEnd + 4;

    const disposition = partHeaders.disposition;
    if (!disposition) {
      throw Errors.parseError('Part missing Content-Disposition header');
    }

    const { name, filename } = parseContentDisposition(disposition);
    if (!name) {
      throw Errors.parseError('Part missing name in Content-Disposition');
    }

    // Fast ASCII bound check: UTF-8 length <= name.length * 3
    if (
      name.length * 3 > limits.maxFieldNameSize &&
      encoder.encode(name).length > limits.maxFieldNameSize
    ) {
      throw Errors.parseError(`Field name "${name}" exceeds maximum length`);
    }

    const nextBoundary = scanner.indexOf(data, cursor);
    if (nextBoundary === -1) {
      throw Errors.parseError('Unexpected end of multipart body: missing closing boundary');
    }
    const partEnd = nextBoundary;
    const afterBoundary = nextBoundary + scanner.length;
    const isFinal = scanner.isFinalBoundary(data, afterBoundary);

    const partBody = data.subarray(cursor, partEnd);

    if (filename !== undefined) {
      if (filename === '') {
        cursor = advancePastBoundary(data, nextBoundary, scanner.length, isFinal);
        if (isFinal || nextBoundary === -1) break;
        continue;
      }

      fileCount++;
      if (fileCount > limits.maxFiles) {
        if (abortOnError) {
          await cleanupOnError(storageResults, storage);
          throw Errors.filesLimitExceeded(limits.maxFiles);
        }
        cursor = advancePastBoundary(data, nextBoundary, scanner.length, isFinal);
        if (isFinal || nextBoundary === -1) break;
        continue;
      }

      if (FORBIDDEN_KEYS.has(name)) {
        if (abortOnError) {
          await cleanupOnError(storageResults, storage);
          throw Errors.invalidFieldName(name);
        }
        cursor = advancePastBoundary(data, nextBoundary, scanner.length, isFinal);
        if (isFinal || nextBoundary === -1) break;
        continue;
      }

      const contentType = partHeaders.contentType ?? 'application/octet-stream';
      if (allowedTypes && !isAllowedType(contentType, allowedTypes)) {
        if (abortOnError) {
          await cleanupOnError(storageResults, storage);
          throw Errors.invalidFileType(filename, contentType, allowedTypes);
        }
        cursor = advancePastBoundary(data, nextBoundary, scanner.length, isFinal);
        if (isFinal || nextBoundary === -1) break;
        continue;
      }

      const truncated = partBody.length > limits.maxFileSize;
      if (truncated && abortOnError) {
        await cleanupOnError(storageResults, storage);
        throw Errors.fileTooLarge(filename, limits.maxFileSize);
      }

      const fileData = truncated ? partBody.subarray(0, limits.maxFileSize) : partBody;
      const sanitizedName = sanitizeFilename(filename);
      const encoding = partHeaders.encoding ?? '7bit';

      const fileInfo = {
        fieldName: name,
        originalName: filename,
        sanitizedName,
        encoding,
        mimeType: contentType,
      };

      const directBufferFn = (storage as BufferCapableStorage)[HANDLE_BUFFER];
      try {
        const result =
          directBufferFn !== undefined
            ? await directBufferFn.call(storage, fileData, fileInfo)
            : await storage.handle(uint8ArrayToReadableStream(fileData), fileInfo);
        storageResults.push(result);

        files.push({
          fieldName: name,
          originalName: filename,
          sanitizedName,
          encoding,
          mimeType: contentType,
          size: result.size,
          truncated,
          buffer: result.buffer,
          path: result.path,
        });
      } catch (error: unknown) {
        await cleanupOnError(storageResults, storage);
        const message = error instanceof Error ? error.message : 'Storage failed';
        throw Errors.storageError(message);
      }
    } else {
      fieldCount++;
      if (fieldCount > limits.maxFields) {
        if (abortOnError) {
          await cleanupOnError(storageResults, storage);
          throw Errors.fieldsLimitExceeded(limits.maxFields);
        }
        cursor = advancePastBoundary(data, nextBoundary, scanner.length, isFinal);
        if (isFinal || nextBoundary === -1) break;
        continue;
      }

      if (FORBIDDEN_KEYS.has(name)) {
        if (abortOnError) {
          await cleanupOnError(storageResults, storage);
          throw Errors.invalidFieldName(name);
        }
        cursor = advancePastBoundary(data, nextBoundary, scanner.length, isFinal);
        if (isFinal || nextBoundary === -1) break;
        continue;
      }

      if (partBody.length > limits.maxFieldSize) {
        throw Errors.parseError(`Field "${name}" value exceeds maximum size`);
      }

      fields[name] = decoder.decode(partBody);
    }

      cursor = advancePastBoundary(data, nextBoundary, scanner.length, isFinal);
      if (isFinal || nextBoundary === -1) break;
    }
  } catch (err) {
    await cleanupOnError(storageResults, storage);
    throw err;
  }

  return { files, fields };
}

/**
 * Parse part headers from raw bytes.
 *
 * Headers are separated by CRLF within the header block.
 * Each header line is `Name: Value`.
 */
interface PartHeaders {
  disposition: string | undefined;
  contentType: string | undefined;
  encoding: string | undefined;
}

function eqAsciiLower(src: string, start: number, end: number, lowerTarget: string): boolean {
  const len = end - start;
  if (len !== lowerTarget.length) return false;
  for (let i = 0; i < len; i++) {
    const c = src.charCodeAt(start + i);
    const lc = c >= 65 && c <= 90 ? c + 32 : c;
    if (lc !== lowerTarget.charCodeAt(i)) return false;
  }
  return true;
}

function parsePartHeaders(headerBytes: Uint8Array, maxPairs: number): PartHeaders {
  const headerText = decoder.decode(headerBytes);
  const len = headerText.length;
  let pos = 0;
  let count = 0;
  let disposition: string | undefined;
  let contentType: string | undefined;
  let encoding: string | undefined;

  while (pos < len) {
    let lineEnd = headerText.indexOf('\r\n', pos);
    if (lineEnd === -1) lineEnd = len;

    if (lineEnd > pos) {
      count++;
      if (count > maxPairs) break;

      const colonIdx = headerText.indexOf(':', pos);
      if (colonIdx !== -1 && colonIdx < lineEnd) {
        let ks = pos;
        let ke = colonIdx;
        while (ks < ke && headerText.charCodeAt(ks) <= 0x20) ks++;
        while (ke > ks && headerText.charCodeAt(ke - 1) <= 0x20) ke--;
        const kLen = ke - ks;
        if (kLen === 19 && eqAsciiLower(headerText, ks, ke, 'content-disposition')) {
          disposition = headerText.slice(colonIdx + 1, lineEnd).trim();
        } else if (kLen === 12 && eqAsciiLower(headerText, ks, ke, 'content-type')) {
          contentType = headerText.slice(colonIdx + 1, lineEnd).trim();
        } else if (kLen === 25 && eqAsciiLower(headerText, ks, ke, 'content-transfer-encoding')) {
          encoding = headerText.slice(colonIdx + 1, lineEnd).trim();
        }
      }
    }

    pos = lineEnd + 2;
  }

  return { disposition, contentType, encoding };
}

function parseContentDisposition(header: string): { name?: string; filename?: string } {
  let name: string | undefined;
  let filename: string | undefined;

  // Fast path for standard `name="..."` / `filename="..."` without RFC 5987 `filename*=`.
  const nameStart = header.indexOf('name="');
  if (nameStart !== -1 && (nameStart === 0 || header.charCodeAt(nameStart - 1) <= 0x20 || header.charCodeAt(nameStart - 1) === 0x3b)) {
    const valStart = nameStart + 6;
    const valEnd = header.indexOf('"', valStart);
    if (valEnd !== -1) {
      name = header.slice(valStart, valEnd);
    }
  }
  if (name === undefined) {
    const nameMatch = /\bname="([^"]*)"/.exec(header) ?? /\bname=([^\s;]+)/.exec(header);
    if (nameMatch) name = nameMatch[1];
  }

  if (!header.includes('filename*=')) {
    const fnStart = header.indexOf('filename="');
    if (fnStart !== -1 && (fnStart === 0 || header.charCodeAt(fnStart - 1) <= 0x20 || header.charCodeAt(fnStart - 1) === 0x3b)) {
      const valStart = fnStart + 10;
      const valEnd = header.indexOf('"', valStart);
      if (valEnd !== -1) {
        filename = header.slice(valStart, valEnd);
        return { name, filename };
      }
    }
  }

  const filenameStarMatch = /\bfilename\*=(?:UTF-8''|utf-8'')([^\s;]+)/i.exec(header);
  if (filenameStarMatch?.[1]) {
    try {
      filename = decodeURIComponent(filenameStarMatch[1]);
    } catch {
      filename = filenameStarMatch[1];
    }
  } else {
    const filenameMatch =
      /\bfilename="([^"]*)"/.exec(header) ?? /\bfilename=([^\s;]+)/.exec(header);
    if (filenameMatch) {
      filename = filenameMatch[1];
    }
  }

  return { name, filename };
}

function findDoubleCrlf(data: Uint8Array, offset: number): number {
  const end = data.length - 4;
  for (let i = offset; i <= end; i++) {
    if (
      data[i] === 0x0d &&
      data[i + 1] === 0x0a &&
      data[i + 2] === 0x0d &&
      data[i + 3] === 0x0a
    ) {
      return i;
    }
  }
  return -1;
}

/**
 * Find a byte pattern within data, starting at offset (portable — avoids Deno slow Buffer polyfill).
 */
function findBytes(data: Uint8Array, pattern: Uint8Array, offset: number): number {
  const patLen = pattern.length;
  if (patLen === 0) return offset;

  const first = pattern[0]!;
  const end = data.length - patLen;
  for (let i = offset; i <= end; i++) {
    if (data[i] !== first) continue;
    let match = true;
    for (let j = 1; j < patLen; j++) {
      if (data[i + j] !== pattern[j]) {
        match = false;
        break;
      }
    }
    if (match) return i;
  }

  return -1;
}

/**
 * Read a ReadableStream into a single Uint8Array.
 *
 * Enforces a maximum body size to prevent memory exhaustion DoS.
 */
async function streamToUint8Array(
  stream: ReadableStream<Uint8Array>,
  maxBodySize: number
): Promise<Uint8Array> {
  return readStreamBounded(stream, maxBodySize, (limit) => Errors.bodySizeExceeded(limit));
}

/**
 * Create a ReadableStream from a Uint8Array.
 * Used to pass file data to StorageStrategy.handle().
 */
function uint8ArrayToReadableStream(data: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  });
}

/**
 * Advance the cursor past a boundary marker and the following CRLF.
 */
function advancePastBoundary(
  data: Uint8Array,
  boundaryStart: number,
  boundaryLength: number,
  isFinal: boolean
): number {
  if (boundaryStart === -1) return data.length;

  let pos = boundaryStart + boundaryLength;

  if (isFinal) {
    pos += 2;
  }

  if (pos + 1 < data.length && data[pos] === 0x0d && data[pos + 1] === 0x0a) {
    pos += 2;
  }

  return pos;
}

function resolveLimits(options: FormDataOptions): ResolvedLimits {
  const limits = options.limits ?? {};

  return {
    maxFileSize: parseLimit(limits.maxFileSize, DEFAULT_MAX_FILE_SIZE),
    maxFiles: limits.maxFiles ?? DEFAULT_MAX_FILES,
    maxFields: limits.maxFields ?? DEFAULT_MAX_FIELDS,
    maxParts: limits.maxParts ?? DEFAULT_MAX_PARTS,
    maxFieldNameSize: limits.maxFieldNameSize ?? DEFAULT_MAX_FIELD_NAME_SIZE,
    maxFieldSize: parseLimit(limits.maxFieldSize, DEFAULT_MAX_FIELD_SIZE),
    maxHeaderPairs: limits.maxHeaderPairs ?? DEFAULT_MAX_HEADER_PAIRS,
    maxBodySize: parseLimit(limits.maxBodySize, DEFAULT_MAX_BODY_SIZE),
  };
}

async function cleanupOnError(
  storageResults: StorageResult[],
  storage: StorageStrategy
): Promise<void> {
  if (!storage.remove) return;

  for (const result of storageResults) {
    try {
      await storage.remove(result);
    } catch {
      void 0;
    }
  }
}

export { extractBoundary } from './constants.js';
