import { HTTP_STATUS_MESSAGES } from './status';

function statusPhraseToCode(phrase: string): string {
  return phrase.replace('Authentication', 'Auth').replace(/'/g, '').replace(/ /g, '_').toUpperCase();
}

function buildErrorCodes(): Readonly<Record<number, string>> {
  const codes: Record<number, string> = {};
  for (const [key, phrase] of Object.entries(HTTP_STATUS_MESSAGES)) {
    const status = Number(key);
    if (status >= 400) {
      codes[status] = statusPhraseToCode(phrase);
    }
  }
  return Object.freeze(codes);
}

export const ERROR_CODES: Readonly<Record<number, string>> = /* @__PURE__ */ buildErrorCodes();

export function codeForStatus(status: number): string {
  if (status >= 400) {
    const phrase = HTTP_STATUS_MESSAGES[status];
    if (phrase !== undefined) {
      return statusPhraseToCode(phrase);
    }
  }
  return `HTTP_${String(status)}`;
}

export const GENERIC_ERROR_CODE = 'INTERNAL_ERROR';

export function resolveErrorCode(error: unknown, status: number): string {
  if (status >= 500) {
    return GENERIC_ERROR_CODE;
  }
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' && code.length > 0 ? code : codeForStatus(status);
}

export const VALIDATION_ERROR_CODE = 'VALIDATION_ERROR';
