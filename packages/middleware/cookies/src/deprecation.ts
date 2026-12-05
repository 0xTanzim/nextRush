let decodeWarned = false;

/** @internal */
export function warnCookieDecodeFailedOnce(cookieName: string): void {
  if (decodeWarned) return;
  decodeWarned = true;
  console.warn(
    `[@nextrush/cookies] custom decode threw for cookie "${cookieName}". ` +
      'Falling back to the parser-sanitized value.'
  );
}

/** @internal */
export function resetCookieDecodeWarning(): void {
  decodeWarned = false;
}
