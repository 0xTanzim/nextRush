import type {
  FetchContext,
  NDJSONStreamWriter,
  SSEStreamOptions,
  SSEStreamWriter,
  StreamOptions,
  StreamRun,
  TextStreamWriter,
} from '@nextrush/types';

export {
  UNINITIALIZED_COOKIES,
  UNINITIALIZED_SIGNED_COOKIES,
} from '@nextrush/errors/capabilities';

export interface WebStreamRunners {
  runTextStream: (
    ctx: FetchContext,
    run: StreamRun<TextStreamWriter>,
    options?: StreamOptions
  ) => Promise<void>;
  runSSEStream: (
    ctx: FetchContext,
    run: StreamRun<SSEStreamWriter>,
    options?: SSEStreamOptions
  ) => Promise<void>;
  runNDJSONStream: (
    ctx: FetchContext,
    run: StreamRun<NDJSONStreamWriter>,
    options?: StreamOptions
  ) => Promise<void>;
}

export type WebStreamRunnersOrLoader =
  | WebStreamRunners
  | (() => WebStreamRunners | Promise<WebStreamRunners>);
