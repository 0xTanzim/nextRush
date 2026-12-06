let warnedDiscardedWrite = false;

export function warnDiscardedWriteOnce(field: string): void {
  if (warnedDiscardedWrite) return;
  warnedDiscardedWrite = true;
  console.warn(
    `[@nextrush/runtime] discarding '${field}': response already flushed; guard on ctx.responded.`
  );
}
