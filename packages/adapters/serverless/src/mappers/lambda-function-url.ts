import type { EventMapper } from '../types';
import {
  readV2PlatformSourceIp,
  v2FromResponse,
  v2ToRequest,
  type ApiGatewayV2Event,
  type ApiGatewayV2Result,
} from './_v2';

export type LambdaFunctionUrlEvent = ApiGatewayV2Event;
export type LambdaFunctionUrlResult = ApiGatewayV2Result;

export const lambdaFunctionUrl: EventMapper<LambdaFunctionUrlEvent, LambdaFunctionUrlResult> = {
  name: 'lambda-function-url',
  toRequest: (event) => v2ToRequest(event),
  fromResponse: (response) => v2FromResponse(response),
  detect: (event) => event.version === '2.0',
  platformSourceIp: readV2PlatformSourceIp,
};
