import { SIGNATURE_SEPARATOR } from './constants.js';

/** Length-prefixed `<len>!name!<len>!value!<len>!issuedAt` so separator characters cannot collide. */
export function buildSignedMessage(name: string, value: string, issuedAt: number): string {
  const issuedAtStr = String(issuedAt);
  return (
    `${String(name.length)}!${name}!` +
    `${String(value.length)}!${value}!` +
    `${String(issuedAtStr.length)}!${issuedAtStr}`
  );
}

/** Split `value.issuedAt.signature` from the right so values containing `.` still parse unambiguously. */
export function splitNewFormat(
  signedValue: string
): { value: string; issuedAt: string; signature: string } | undefined {
  const lastSep = signedValue.lastIndexOf(SIGNATURE_SEPARATOR);
  if (lastSep <= 0) return undefined;

  const secondLastSep = signedValue.lastIndexOf(SIGNATURE_SEPARATOR, lastSep - 1);
  if (secondLastSep === -1) return undefined;

  const issuedAt = signedValue.slice(secondLastSep + 1, lastSep);
  if (!/^\d+$/.test(issuedAt)) return undefined;

  const value = signedValue.slice(0, secondLastSep);
  const signature = signedValue.slice(lastSep + 1);
  if (!value || !signature) return undefined;

  return { value, issuedAt, signature };
}
