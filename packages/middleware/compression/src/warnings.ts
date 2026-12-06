let warned = false;

export function warnNoOutgoingBodyOnce(): void {
  if (warned) return;
  warned = true;
  console.warn(
    '[@nextrush/compression] no outgoing response available: this adapter exposes no recorded ' +
      'response for a middleware to rewrite, so nothing can be compressed. Every shipped ' +
      'NextRush adapter records one — see the "Response model" section of the package README.'
  );
}

export function resetNoOutgoingBodyWarning(): void {
  warned = false;
}
