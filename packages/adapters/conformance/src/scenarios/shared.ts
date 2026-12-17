import type { BodyParserOptions } from '@nextrush/body-parser';

/**
 * Per-run adjustments for the reusable suite.
 *
 * @remarks
 * The suite exercises one body-parser configuration: with no options the
 * middleware runs its documented default (eager parsing). A caller can pass
 * `{ bodyParser: { lazy: true } }` to run the same scenarios through deferred
 * parsing, which proves the two modes are observationally identical instead of
 * trusting the lazy unit tests alone.
 */
export interface ConformanceSuiteOptions {
  /** Options applied to every `bodyParser()` the suite installs. */
  readonly bodyParser?: BodyParserOptions;
}
