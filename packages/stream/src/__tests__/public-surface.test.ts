import { describe, expect, expectTypeOf, it } from 'vitest';
import * as streamApi from '../index';
import * as streamSymbolsApi from '../symbols';
import type {
  BaseStreamWriter,
  NDJSONStreamWriter,
  SSEConsumeOptions,
  SSEEvent,
  SSEStreamOptions,
  SSEStreamWriter,
  StreamCapableContext,
  StreamOptions,
  StreamRun,
  StreamSource,
  TextStreamWriter,
} from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(streamApi).sort();

    const expectedRuntime = [
      'STREAM_SINK_KEY',
      'StreamAbortedError',
      'formatSSE',
      'formatSSEComment',
      'StreamController',
      'ndjson',
      'runNDJSONStream',
      'runSSEStream',
      'runTextStream',
      'sse',
      'stream',
      'NDJSONWriter',
      'SSEWriter',
      'TextWriter',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });

  it('exports exactly STREAM_SINK_KEY from @nextrush/stream/symbols', () => {
    expect(Object.keys(streamSymbolsApi).sort()).toEqual(['STREAM_SINK_KEY']);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [
      StreamCapableContext,
      BaseStreamWriter,
      NDJSONStreamWriter,
      SSEConsumeOptions,
      SSEEvent,
      SSEStreamOptions,
      SSEStreamWriter,
      StreamOptions,
      StreamRun<BaseStreamWriter>,
      StreamSource<unknown>,
      TextStreamWriter,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
