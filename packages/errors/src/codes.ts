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

const codeCache: Record<number, string> = Object.create(null) as Record<number, string>;

export function codeForStatus(status: number): string {
  const cached = codeCache[status];
  if (cached !== undefined) return cached;
  const phrase = status >= 400 ? HTTP_STATUS_MESSAGES[status] : undefined;
  const code = phrase !== undefined ? statusPhraseToCode(phrase) : `HTTP_${String(status)}`;
  if (status >= 100 && status <= 599 && status === (status | 0)) codeCache[status] = code;
  return code;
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
