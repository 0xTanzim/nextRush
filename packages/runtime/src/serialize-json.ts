function describeValue(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (typeof value === 'function') return 'a function';
  if (typeof value === 'symbol') return 'a Symbol';
  return typeof value;
}

function unrepresentableMessage(value: unknown, cause: unknown): string {
  const engineText = cause instanceof Error ? cause.message : '';
  if (/circular/i.test(engineText)) return 'Cannot serialize circular JSON structure';
  if (/bigint/i.test(engineText)) return 'Cannot serialize BigInt as JSON';
  return `Cannot serialize ${describeValue(value)} as JSON`;
}

function serializationError(message: string, cause?: unknown): TypeError {
  return cause === undefined ? new TypeError(message) : new TypeError(message, { cause });
}

export function serializeJson(value: unknown): string {
  let json: string | undefined;
  try {
    json = JSON.stringify(value) as string | undefined;
  } catch (cause) {
    throw serializationError(unrepresentableMessage(value, cause), cause);
  }
  if (json === undefined) {
    throw serializationError(`Cannot serialize ${describeValue(value)} as JSON`);
  }
  return json;
}
