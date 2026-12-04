/**
 * @nextrush/request-id - Validation
 *
 * Security validation for incoming request IDs.
 *
 * @packageDocumentation
 */

import { DEFAULT_MAX_LENGTH, MIN_ID_LENGTH } from './constants';
import type { IdValidator } from './types';

const SAFE_CHAR_LUT = new Uint8Array(128);
for (let c = 48; c <= 57; c++) SAFE_CHAR_LUT[c] = 1;
for (let c = 65; c <= 90; c++) SAFE_CHAR_LUT[c] = 1;
for (let c = 97; c <= 122; c++) SAFE_CHAR_LUT[c] = 1;
SAFE_CHAR_LUT[45] = 1;
SAFE_CHAR_LUT[95] = 1;

const HEX_CHAR_LUT = new Uint8Array(128);
for (let c = 48; c <= 57; c++) HEX_CHAR_LUT[c] = 1;
for (let c = 65; c <= 70; c++) HEX_CHAR_LUT[c] = 1;
for (let c = 97; c <= 102; c++) HEX_CHAR_LUT[c] = 1;

/**
 * Validates UUID v4 format.
 *
 * @param id - The ID to validate
 * @returns True if the ID matches UUID v4 format
 */
export function isValidUuid(id: string): boolean {
  if (id.length !== 36) return false;
  if (
    id.charCodeAt(8) !== 45 ||
    id.charCodeAt(13) !== 45 ||
    id.charCodeAt(18) !== 45 ||
    id.charCodeAt(23) !== 45 ||
    id.charCodeAt(14) !== 52
  ) {
    return false;
  }
  const variant = id.charCodeAt(19);
  if (
    variant !== 56 &&
    variant !== 57 &&
    variant !== 97 &&
    variant !== 98 &&
    variant !== 65 &&
    variant !== 66
  ) {
    return false;
  }
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23 || i === 14 || i === 19) continue;
    const c = id.charCodeAt(i);
    if (c >= 128 || HEX_CHAR_LUT[c] === 0) return false;
  }
  return true;
}

/**
 * Validates that an ID contains only safe characters.
 * Prevents header injection attacks by rejecting:
 * - Control characters
 * - Newlines (CRLF injection)
 * - Spaces and special characters
 *
 * @param id - The ID to validate
 * @returns True if the ID contains only safe characters
 */
export function isSafeId(id: string): boolean {
  const len = id.length;
  if (len === 0) return false;
  for (let i = 0; i < len; i++) {
    const c = id.charCodeAt(i);
    if (c >= 128 || SAFE_CHAR_LUT[c] === 0) return false;
  }
  return true;
}

/**
 * Validates ID length within acceptable bounds.
 *
 * @param id - The ID to validate
 * @param maxLength - Maximum allowed length
 * @returns True if the ID length is valid
 */
export function isValidLength(id: string, maxLength: number = DEFAULT_MAX_LENGTH): boolean {
  return id.length >= MIN_ID_LENGTH && id.length <= maxLength;
}

/**
 * Comprehensive ID validator combining all security checks.
 *
 * Validates that the ID:
 * - Has valid length (1-128 characters by default)
 * - Contains only safe characters (alphanumeric, hyphen, underscore)
 * - Does not contain control characters or CRLF sequences
 *
 * @param id - The ID to validate
 * @param maxLength - Maximum allowed length
 * @returns True if the ID passes all validation checks
 */
export function validateId(id: string, maxLength: number = DEFAULT_MAX_LENGTH): boolean {
  return isValidLength(id, maxLength) && isSafeId(id);
}

/**
 * Creates a custom validator with specified maximum length.
 *
 * @param maxLength - Maximum allowed length for IDs
 * @returns Validator function
 */
export function createValidator(maxLength: number = DEFAULT_MAX_LENGTH): IdValidator {
  return (id: string) => validateId(id, maxLength);
}

/**
 * Default validator using UUID format.
 * Validates that incoming IDs match UUID v4 format.
 */
export const defaultValidator: IdValidator = isValidUuid;

/**
 * Permissive validator that accepts any safe ID.
 * Allows alphanumeric IDs with hyphens and underscores.
 * Note: Length and safety checks are already performed by the middleware
 * before this validator is called, so this only checks the safe character pattern.
 */
export const permissiveValidator: IdValidator = (id: string) => isSafeId(id);
