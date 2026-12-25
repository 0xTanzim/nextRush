import { formatBytes } from '@nextrush/http-codec/text';
import type { FormDataErrorCode } from './types.js';

const V8Error = Error as {
  captureStackTrace?: (targetObject: object, constructorOpt?: object) => void;
};

/**
 * Error thrown when multipart parsing fails.
 *
 * Includes HTTP status code, error code, and whether
 * the message is safe to expose to clients.
 */
export class FormDataError extends Error {
  public readonly status: number;
  public readonly code: FormDataErrorCode;
  public readonly expose: boolean;

  constructor(message: string, status: number, code: FormDataErrorCode) {
    super(message);
    this.name = 'FormDataError';
    this.status = status;
    this.code = code;
    this.expose = status < 500;

    if (typeof V8Error.captureStackTrace === 'function') {
      V8Error.captureStackTrace(this, FormDataError);
    }
  }

  toJSON(): {
    schema: 'nextrush.error.v1';
    error: FormDataErrorCode;
    name: string;
    message: string;
    status: number;
    code: FormDataErrorCode;
  } {
    return {
      schema: 'nextrush.error.v1',
      error: this.code,
      name: this.name,
      message: this.message,
      status: this.status,
      code: this.code,
    };
  }
}

export const Errors = {
  fileTooLarge(filename: string, limit: number): FormDataError {
    return new FormDataError(
      `File "${safeDisplay(filename)}" exceeds the ${formatBytes(limit)} size limit`,
      413,
      'FILE_TOO_LARGE'
    );
  },

  filesLimitExceeded(limit: number): FormDataError {
    return new FormDataError(
      `Maximum number of files (${String(limit)}) exceeded`,
      413,
      'FILES_LIMIT_EXCEEDED'
    );
  },

  fieldsLimitExceeded(limit: number): FormDataError {
    return new FormDataError(
      `Maximum number of fields (${String(limit)}) exceeded`,
      413,
      'FIELDS_LIMIT_EXCEEDED'
    );
  },

  partsLimitExceeded(limit: number): FormDataError {
    return new FormDataError(
      `Maximum number of parts (${String(limit)}) exceeded`,
      413,
      'PARTS_LIMIT_EXCEEDED'
    );
  },

  invalidContentType(contentType: string): FormDataError {
    return new FormDataError(
      `Expected multipart/form-data but received "${safeDisplay(contentType)}"`,
      415,
      'INVALID_CONTENT_TYPE'
    );
  },

  invalidFieldName(name: string): FormDataError {
    return new FormDataError(
      `Invalid field name: "${safeDisplay(name)}"`,
      400,
      'INVALID_FIELD_NAME'
    );
  },

  invalidFileType(filename: string, mimeType: string, allowed: string[]): FormDataError {
    return new FormDataError(
      `File "${safeDisplay(filename)}" has type "${safeDisplay(mimeType)}" which is not in allowed types: ${allowed.join(', ')}`,
      415,
      'INVALID_FILE_TYPE'
    );
  },

  storageError(message: string): FormDataError {
    return new FormDataError(`Storage error: ${message}`, 500, 'STORAGE_ERROR');
  },

  parseError(message: string): FormDataError {
    return new FormDataError(`Multipart parse error: ${message}`, 400, 'PARSE_ERROR');
  },

  requestAborted(): FormDataError {
    return new FormDataError(
      'Request aborted by client during file upload',
      400,
      'REQUEST_ABORTED'
    );
  },

  bodySizeExceeded(limit: number): FormDataError {
    return new FormDataError(
      `Request body exceeds the ${formatBytes(limit)} size limit`,
      413,
      'BODY_SIZE_EXCEEDED'
    );
  },
} as const;



/** Truncate and strip control characters from user-supplied strings for safe error messages */
function safeDisplay(input: string, maxLen = 80): string {
  let cleaned = '';
  for (let i = 0; i < input.length; i++) {
    if (input.charCodeAt(i) >= 0x20) {
      cleaned += input.charAt(i);
    }
  }
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen)}...`;
}
