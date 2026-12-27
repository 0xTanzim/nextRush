import { describe, expect, expectTypeOf, it } from 'vitest';
import * as adapterServerlessApi from '../index';
import type {
  ApiGatewayV1Event,
  ApiGatewayV1Result,
  ApiGatewayV2Event,
  ApiGatewayV2Result,
  AwsLambdaStreaming,
  AzureEvent,
  AzureHttpRequestLike,
  AzureHttpResponseLike,
  AzureResult,
  EventMapper,
  GcfEvent,
  GcfHttpRequest,
  GcfHttpResponse,
  GcfResult,
  LambdaEvent,
  LambdaFunctionUrlEvent,
  LambdaFunctionUrlResult,
  LambdaResponseStream,
  LambdaResult,
  LambdaStreamMetadata,
  PrepareServerlessOptions,
  PrepareServerlessResult,
  ServerlessAdapterOptions,
  ServerlessHandler,
  ServerlessHandlerOptions,
  StreamingLambdaHandler,
  VercelHandler,
  VercelHandlerOptions,
  VercelIncomingMessageLike,
  VercelListenOptions,
  VercelRouteHandlers,
  VercelServerResponseLike,
  VercelWebHandler,
} from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(adapterServerlessApi).sort();

    const expectedRuntime = [
      'createLambdaHandler',
      'createGoogleHandler',
      'createGcfHandler',
      'createAzureHandler',
      'createVercelHandler',
      'createLambdaStreamingHandler',
      'isServerlessEnvironment',
      'isStandaloneEnvironment',
      'listenIfStandalone',

      'createServerlessAdapter',
      'createGoogleEventHandler',
      'createAzureEventHandler',
      'toGcfEvent',
      'writeGcfResult',
      'toAzureEvent',
      'toAzureResponse',
      'toVercelWebRequest',
      'writeVercelWebResponse',

      'lambdaFunctionUrl',
      'apigwV2',
      'apigwV1',
      'gcf',
      'azure',

      'prepareServerlessPackage',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [
      LambdaEvent,
      LambdaResult,
      AwsLambdaStreaming,
      LambdaResponseStream,
      LambdaStreamMetadata,
      StreamingLambdaHandler,
      ServerlessHandlerOptions,
      EventMapper<object, object>,
      ServerlessAdapterOptions<object, object>,
      ServerlessHandler<object, object>,
      LambdaFunctionUrlEvent,
      LambdaFunctionUrlResult,
      ApiGatewayV2Event,
      ApiGatewayV2Result,
      ApiGatewayV1Event,
      ApiGatewayV1Result,
      GcfEvent,
      GcfResult,
      AzureEvent,
      AzureResult,
      GcfHttpRequest,
      GcfHttpResponse,
      AzureHttpRequestLike,
      AzureHttpResponseLike,
      VercelIncomingMessageLike,
      VercelServerResponseLike,
      VercelHandler,
      VercelHandlerOptions,
      VercelListenOptions,
      VercelRouteHandlers,
      VercelWebHandler,
      PrepareServerlessOptions,
      PrepareServerlessResult,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
