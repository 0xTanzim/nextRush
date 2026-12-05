/**
 * Resolution guard for the `nextrush/class` subpath's optional peer dependencies.
 *
 * `@nextrush/class` and `@nextrush/di` are optional peer dependencies of `nextrush`.
 */

const MISSING_MODULE_PATTERN = /Cannot find (?:module|package) '(@nextrush\/class|@nextrush\/di)'/;

/**
 * Given an error thrown while loading `nextrush/class`, return an actionable message if it is
 * the specific "the optional class/DI peer is not installed" case, or `null` if the error is
 * unrelated (in which case the caller should re-throw the original error unchanged).
 */
export function describeMissingClassPeerError(err: unknown): string | null {
  const message = err instanceof Error ? err.message : String(err);
  if (!MISSING_MODULE_PATTERN.test(message)) {
    return null;
  }

  return (
    'nextrush/class requires @nextrush/class and @nextrush/di as optional peer ' +
    'dependencies, which are not installed in this project. Install them:\n' +
    '  pnpm add @nextrush/class @nextrush/di'
  );
}
