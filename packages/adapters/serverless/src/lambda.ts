import type { Application } from '@nextrush/core';
import { createServerlessAdapter } from './adapter';
import {
  apigwV1,
  type ApiGatewayV1Event,
  type ApiGatewayV1Result,
} from './mappers/apigw-v1';
import {
  lambdaFunctionUrl,
  type LambdaFunctionUrlEvent,
  type LambdaFunctionUrlResult,
} from './mappers/lambda-function-url';
import type { AppSource, EventMapper, ServerlessHandler, ServerlessHandlerOptions } from './types';

export type LambdaEvent = LambdaFunctionUrlEvent | ApiGatewayV1Event;
export type LambdaResult = LambdaFunctionUrlResult | ApiGatewayV1Result;

const lambdaMappers: readonly EventMapper<LambdaEvent, LambdaResult>[] = [
  lambdaFunctionUrl,
  apigwV1,
];

export function createLambdaHandler(
  app: AppSource<Application>,
  options: ServerlessHandlerOptions = {}
): ServerlessHandler<LambdaEvent, LambdaResult> {
  return createServerlessAdapter<LambdaEvent, LambdaResult>({
    mappers: lambdaMappers,
    platform: 'lambda',
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    ...(options.waitUntilTimeout !== undefined ? { waitUntilTimeout: options.waitUntilTimeout } : {}),
  }).createHandler(app);
}
