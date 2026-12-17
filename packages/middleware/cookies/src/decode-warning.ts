let decodeWarned = false;

export function warnCookieDecodeFailedOnce(cookieName: string): void {
  if (decodeWarned) return;
  decodeWarned = true;
  console.warn(
    `[@nextrush/cookies] custom decode threw for cookie "${cookieName}". ` +
      'Falling back to the parser-sanitized value.'
  );
}

export function resetCookieDecodeWarning(): void {
  decodeWarned = false;
}
