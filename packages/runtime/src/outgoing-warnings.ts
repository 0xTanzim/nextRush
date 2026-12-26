const warnedOwners = new WeakSet<object>();
let warnedDefault = false;

export function warnDiscardedWriteOnce(field: string, owner?: unknown): void {
  if ((typeof owner === 'object' && owner !== null) || typeof owner === 'function') {
    if (warnedOwners.has(owner)) return;
    warnedOwners.add(owner);
  } else {
    if (warnedDefault) return;
    warnedDefault = true;
  }
  console.warn(
    `[@nextrush/runtime] discarding '${field}': response already flushed; guard on ctx.responded.`
  );
}
