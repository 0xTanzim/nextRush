/**
 * @nextrush/runtime - JSON body serialization
 *
 * One helper produces the JSON body for every JSON response method on both
 * adapter families, so a value with no JSON representation fails the same way
 * everywhere: a typed error naming the offending value class, thrown before the
 * response is touched (see `response-builder.ts` and the Node context).
 *
 * @packageDocumentation
 */

/**
 * Name a value's class for the failure message.
 *
 * @remarks
 * Only the classes that make `JSON.stringify` return no text are named here.
 * Every other unrepresentable value makes it *throw*, and the engine's own
 * message names the class (a BigInt, a circular structure) — see
 * {@link unrepresentableMessage}.
 */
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
