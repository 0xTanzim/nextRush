import { describe, expect, expectTypeOf, it } from 'vitest';
import * as typesApi from '../index';

import { BODY_READER, ContentType, HTTP_METHODS, HttpStatus, OUTGOING_RESPONSE, ROUTE_METADATA, SECURITY_AUDIT, DISPATCH_SETTLED_SYNC, RESOLVED_PROMISE, SET_TRUSTED_HEADERS, hdrBit } from '../index';

import type {
  AdapterContext,
  AdapterContextFactory,
  AuditableMiddleware,
  BaseStreamWriter,
  BodySource,
  BodySourceOptions,
  ClassProvider,
  CommonHttpMethod,
  Constructor,
  Container,
  Context,
  ContextOptions,
  ContextState,
  ContentTypeValue,
  Extension,
  ExtensionContext,
  ExtensionHost,
  FactoryProvider,
  FetchAdapter,
  FetchContext,
  FetchHandler,
  FetchHandlerOptions,
  HandlerOptions,
  HttpMethod,
  HttpStatusCode,
  InferOutput,
  IncomingHeaders,
  Logger,
  MetadataContribution,
  Middleware,
  NDJSONStreamWriter,
  Next,
  NodeStreamLike,
  OutgoingHeaders,
  OutgoingResponseHandle,
  ParsedBody,
  Provider,
  QueryParams,
  RawHttp,
  RegisterOptions,
  ResponseBody,
  ResponseHeaders,
  ResponseOptions,
  Route,
  RouteDefinition,
  RouteEntry,
  RouteHandler,
  RouteMatch,
  RouteMetadata,
  RouteMetaMarker,
  RouteParam,
  RouteParams,
  RoutePattern,
  Router,
  RouterOptions,
  Runtime,
  RuntimeCapabilities,
  RuntimeInfo,
  Scope,
  SecurityAuditCheck,
  SecurityAudited,
  SecurityAuditVerdict,
  ServerAdapter,
  ServerAddress,
  ServerHandle,
  ServiceOptions,
  SSEEvent,
  SSEStreamWriter,
  StandardSchemaIssue,
  StandardSchemaPathSegment,
  StandardSchemaProps,
  StandardSchemaResult,
  StandardSchemaV1,
  StreamRun,
  StreamSource,
  TextStreamWriter,
  Token,
  UniversalFetchHandler,
  ValueProvider,
  WebStreamLike,
} from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(typesApi).sort();

    const expectedRuntime = [
      'ContentType',
      'HTTP_METHODS',
      'HttpStatus',
      'ROUTE_METADATA',
      'OUTGOING_RESPONSE',
      'SECURITY_AUDIT',
      'DISPATCH_SETTLED_SYNC',
      'RESOLVED_PROMISE',
      'BODY_READER',
      'SET_TRUSTED_HEADERS',
      'hdrBit',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
    expect(typeof ContentType).toBe('object');
    expect(typeof HttpStatus).toBe('object');
    expect(Array.isArray(HTTP_METHODS)).toBe(true);
    expect(HTTP_METHODS).toContain('QUERY');
    expectTypeOf<'QUERY'>().toExtend<HttpMethod>();
    expectTypeOf<'QUERY'>().toExtend<CommonHttpMethod>();
    expectTypeOf<Router['query']>().toBeFunction();
    expectTypeOf<RouteMetadata['acceptQuery']>().toEqualTypeOf<readonly string[] | undefined>();
    expect(typeof ROUTE_METADATA).toBe('symbol');
    expect(typeof OUTGOING_RESPONSE).toBe('symbol');
    expect(typeof DISPATCH_SETTLED_SYNC).toBe('symbol');
    expect(typeof RESOLVED_PROMISE).toBe('object');
    expect(typeof SECURITY_AUDIT).toBe('symbol');
    expect(typeof BODY_READER).toBe('symbol');
    expect(typeof SET_TRUSTED_HEADERS).toBe('symbol');
    expect(typeof hdrBit).toBe('function');
  });
});

describe('Public API surface (type-only exports, incl. runtime-adapter-contract)', () => {
  it('the adapter contract triad stays importable from the barrel', () => {
    expectTypeOf<ServerAdapter<object, object>>().not.toBeNever();
    expectTypeOf<FetchAdapter<object>>().not.toBeNever();
    expectTypeOf<AdapterContextFactory<readonly unknown[]>>().not.toBeNever();
    expectTypeOf<UniversalFetchHandler>().not.toBeNever();
  });

  it('every other listed type-only export remains importable from the barrel', () => {
    type Surface = [
      AdapterContext,
      AuditableMiddleware,
      BaseStreamWriter,
      BodySource,
      BodySourceOptions,
      ClassProvider<object>,
      CommonHttpMethod,
      Constructor,
      Container,
      Context,
      ContextOptions,
      ContextState,
      ContentTypeValue,
      Extension,
      ExtensionContext,
      ExtensionHost,
      FactoryProvider<object>,
      FetchContext,
      FetchHandler,
      FetchHandlerOptions,
      HandlerOptions,
      HttpMethod,
      HttpStatusCode,
      InferOutput<never>,
      IncomingHeaders,
      Logger,
      MetadataContribution,
      Middleware,
      NDJSONStreamWriter,
      Next,
      NodeStreamLike,
      OutgoingHeaders,
      OutgoingResponseHandle,
      ParsedBody,
      Provider<object>,
      QueryParams,
      RawHttp,
      RegisterOptions,
      ResponseBody,
      ResponseHeaders,
      ResponseOptions,
      Route,
      RouteDefinition,
      RouteEntry,
      RouteHandler,
      RouteMatch,
      RouteMetadata,
      RouteMetaMarker,
      RouteParam,
      RouteParams,
      RoutePattern,
      Router,
      RouterOptions,
      Runtime,
      RuntimeCapabilities,
      RuntimeInfo,
      Scope,
      SecurityAuditCheck,
      SecurityAudited,
      SecurityAuditVerdict,
      ServerAddress,
      ServerHandle,
      ServiceOptions,
      SSEEvent,
      SSEStreamWriter,
      StandardSchemaIssue,
      StandardSchemaPathSegment,
      StandardSchemaProps,
      StandardSchemaResult<unknown>,
      StandardSchemaV1,
      StreamRun<BaseStreamWriter>,
      StreamSource<unknown>,
      TextStreamWriter,
      Token,
      UniversalFetchHandler,
      ValueProvider<object>,
      WebStreamLike,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
