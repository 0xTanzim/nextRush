export type {
  BodySource,
  BodySourceOptions,
  PlatformId,
  Runtime,
  RuntimeCapabilities,
  RuntimeInfo,
} from '@nextrush/types';

export {
  detectEdgeRuntime,
  detectPlatform,
  detectRuntime,
  capabilitiesFor,
  getRuntime,
  getRuntimeCapabilities,
  getRuntimeInfo,
  getRuntimeVersion,
  isBun,
  isDeno,
  isEdge,
  isNode,
  isRuntime,
  resetRuntimeCache,
} from './detection';

export type { EdgeRuntimeInfo, PlatformInfo } from './detection';


export {
  BunProfile,
  CloudflareProfile,
  DenoDeployProfile,
  DenoProfile,
  EdgeProfile,
  LambdaProfile,
  NodeProfile,
  VercelEdgeProfile,
  capabilityProfileFor,
} from './profiles';
export type { CapabilityProfile } from './profiles';

export { createNullProtoBag, NULL_PROTO } from './null-proto';
export { EMPTY_QUERY, parseQueryRange, parseQueryString } from './query';

export {
  DEFAULT_KEEP_ALIVE_TIMEOUT_MS,
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  METHODS_WITHOUT_BODY,
} from './constants';

export {
  getClientIp,
  getEdgeClientIp,
  headersToRecord,
  isValidClientIp,
  resolveClientIp,
} from './headers';
export type { ClientIpOptions, HeaderLookup } from './headers';
export { isTrustedPeer, resolveByHopCount, resolveByPeerList } from './proxy-trust';
export type { ProxyTrust } from '@nextrush/types';


export { combineAbortSignal, deriveDeadlineSignal } from './request-signal';
export type { CombinedAbort } from './request-signal';

export { normalizeStartupError, ServerStartError } from './server-error';
export type { ServerStartErrorCode } from './server-error';


export { UNINITIALIZED_COOKIES, UNINITIALIZED_SIGNED_COOKIES } from './capabilities';
export { SNAPSHOT_RESPONSE_HEADERS_KEY } from './symbols';


export { OutgoingResponse } from './outgoing-response';
export type { OutgoingBody, OutgoingHeaderEntry } from './outgoing-response';
export { sameHeaderName, specialHeaderMask } from './outgoing-headers';


export { jsonErrorResponse, WebResponseBuilder } from './response-builder';
export { assertHeaderSafe, isBodylessResponse } from './header-guards';
export { measureBodyLength, prepareBody } from './response-body';
export type { PreparedBody } from './response-body';
export { serializeJson } from './serialize-json';
export { LAST_RESORT_ERROR_STATUS, unansweredErrorBody } from './unanswered-response';

export {
  applyResponseHeaders,
  applyStatusOrOptions,
  assertResponseStatus,
  readContextBody,
  resolveResponseArgs,
} from './response-args';
export type { HeaderWriter, ResolvedResponseArgs, StatusResponseTarget } from './response-args';


export { createBootGate } from './boot-gate';
export type { BootableApp, BootGate, BootGateOptions } from './boot-gate';
export { createWebRunner, SETTLE_TURNS } from './web-runner';
export { buildNativeRouteTable, createNativeRouteHandler, isNativeRouteEligible } from './native-routes';
export type { NativeRouteHandlerFn, NativeRouteTableOptions } from './native-routes';
export {
  DEADLINE_CAPACITY_EXCEEDED_MESSAGE,
  DeadlineScheduler,
  deferMicrotasks,
} from './deadline-scheduler';
export type {
  WebRunnerApp,
  WebRunnerContext,
  WebRunnerOptions,
} from './web-runner';


export { WebContextBase } from './web-context-base';
export type { WebRawHttp, WebStreamRunners } from './web-context-base';

export {
  AbstractBodySource,
  assertValidMaxBodySize,
  BodyConsumedError,
  BodyTooLargeError,
  RequestAbortedError,
  createStreamAbortedError,
  DEFAULT_BODY_LIMIT,
  EmptyBodySource,
  WebBodySource,
  createEmptyBodySource,
  createWebBodySource,
  resolveBodyLimit,
} from './body-source';


export {
  createUniversalFetchHandler,
  DEFAULT_UNIVERSAL_TIMEOUT_MS,
} from './universal-runner';
export type { UniversalFetchOptions } from './universal-runner';

export { UniversalWebContext } from './universal-context';
export type {
  UniversalContextOptions,
  UniversalExecutionContext,
} from './universal-context';

export { memoizeAppSource, resolveAppSourceSync } from './memoize-app';
export {
  createLoadShedder,
  createServerErrorHandler,
  createServiceUnavailableResponse,
  extractLoadShedPath,
  SERVICE_UNAVAILABLE_JSON,
  wrapWithLoadShedder,
  type LoadShedder,
  type LoadSheddingOptions,
} from './load-shedder';
export { drainAndCloseServer, wireGracefulShutdown, type GracefulShutdownOptions } from './graceful-shutdown';
export {
  drainTrackedPromises,
  EMPTY_WAIT_UNTIL_PROMISES,
  resolveGlobalWaitUntilContext,
  trackBackgroundPromise,
} from './wait-until';
export { decodeTextBytes } from './text-decoder';
export { parseTargetInto, TARGET_SLOT } from './request-target';
export {
  getActiveAxCapture,
  registerAxCaptureProvider,
  type AxCaptureFn,
  type AxCaptureProvider,
} from './ax-capture';
export type { ClientAddress } from './web-context-base';

