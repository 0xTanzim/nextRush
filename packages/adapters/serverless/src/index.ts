export { createLambdaHandler } from './lambda';
export type { LambdaEvent, LambdaResult } from './lambda';
export { createGoogleHandler, createGcfHandler } from './google';
export { createAzureHandler } from './azure';
export {
  createVercelHandler,
  isServerlessEnvironment,
  isStandaloneEnvironment,
  listenIfStandalone,
} from './vercel';
export type {
  VercelHandler,
  VercelHandlerOptions,
  VercelListenOptions,
  VercelRouteHandlers,
  VercelWebHandler,
} from './types';
export { createLambdaStreamingHandler } from './lambda-streaming';
export type {
  AwsLambdaStreaming,
  LambdaResponseStream,
  LambdaStreamMetadata,
  StreamingLambdaHandler,
} from './lambda-streaming';
export type { ServerlessHandlerOptions } from './types';

export { createServerlessAdapter } from './adapter';
export type { EventMapper, ServerlessAdapterOptions, ServerlessHandler } from './types';

export { createGoogleEventHandler, toGcfEvent, writeGcfResult } from './google';
export { createAzureEventHandler, toAzureEvent, toAzureResponse } from './azure';
export { toVercelWebRequest, writeVercelWebResponse } from './vercel';
export type {
  AzureHttpRequestLike,
  AzureHttpResponseLike,
  GcfHttpRequest,
  GcfHttpResponse,
  VercelIncomingMessageLike,
  VercelServerResponseLike,
} from './platform-shapes';

export { lambdaFunctionUrl } from './mappers/lambda-function-url';
export type {
  LambdaFunctionUrlEvent,
  LambdaFunctionUrlResult,
} from './mappers/lambda-function-url';

export { apigwV2 } from './mappers/apigw-v2';
export type { ApiGatewayV2Event, ApiGatewayV2Result } from './mappers/apigw-v2';

export { apigwV1 } from './mappers/apigw-v1';
export type { ApiGatewayV1Event, ApiGatewayV1Result } from './mappers/apigw-v1';

export { gcf } from './mappers/gcf';
export type { GcfEvent, GcfResult } from './mappers/gcf';

export { azure } from './mappers/azure';
export type { AzureEvent, AzureResult } from './mappers/azure';

export { prepareServerlessPackage } from './packaging';
export type { PrepareServerlessOptions, PrepareServerlessResult } from './packaging';

