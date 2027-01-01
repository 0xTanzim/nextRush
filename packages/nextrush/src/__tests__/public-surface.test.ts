import { describe, expect, expectTypeOf, it } from 'vitest';
import * as nextrushApi from '../index';
import * as nextrushAxApi from '../ax';
import * as nextrushNodeApi from '../node';
import * as nextrushServeApi from '../serve';
import * as nextrushFetchApi from '../fetch';
import { Application, ContentType, HttpStatus, ERROR_CODES, codeForStatus, HttpError, NextRushError, BadRequestError, BadGatewayError, ConflictError, ForbiddenError, GatewayTimeoutError, InternalServerError, MethodNotAllowedError, NotFoundError, NotImplementedError, ServiceUnavailableError, TooManyRequestsError, UnauthorizedError, UnprocessableEntityError, ValidationError, acceptQuery, createError, errorHandler, isHttpError, notFoundHandler, Router, compose, createApp, createRouter, endpoint } from '../index';
import type { ApplicationOptions, ComposedMiddleware, RouterOptions, ErrorHandlerOptions, HttpErrorOptions, ValidationIssue, Context, Extension, ExtensionContext, HttpMethod, HttpStatusCode, Middleware, Next, RouteHandler, RouteMetadata, Runtime } from '../index';
import type { ServeOptions, ServerInstance } from '../node';
import type { UniversalFetchHandler, UniversalFetchOptions, UniversalWebContext } from '../fetch';
import type {
  AppOverrides,
  BatchOptions,
  CompiledIRDiagnostic,
  CompiledRouteDiagnostic,
  DoctorOptions,
  ProjectedStandardSchema,
  SecurityAnalysisOptions,
  SemanticAppProjection,
  SemanticRouteProjection,
  SemanticStageProjection,
  SkippedOptimization,
  SkippedOptimizationCode,
  SnapshotReport,
  TraceOptions,
} from '../ax';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(nextrushApi).sort();

    const expectedRuntime = [
      'acceptQuery',
      'createApp',
      'createGuard',
      'forwardStageMeta',
      'Application',
      'compose',
      'Router',
      'createRouter',
      'endpoint',
      'BadGatewayError',
      'BadRequestError',
      'ConflictError',
      'ForbiddenError',
      'GatewayTimeoutError',
      'HttpError',
      'InternalServerError',
      'MethodNotAllowedError',
      'NextRushError',
      'NotFoundError',
      'NotImplementedError',
      'ServiceUnavailableError',
      'TooManyRequestsError',
      'UnauthorizedError',
      'UnprocessableEntityError',
      'createError',
      'errorHandler',
      'isHttpError',
      'notFoundHandler',
      'ERROR_CODES',
      'codeForStatus',
      'ValidationError',
      'ContentType',
      'HttpStatus',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
    expect(typeof createApp).toBe('function');
    expect(typeof Application).toBe('function');
    expect(typeof HttpError).toBe('function');
    expect(typeof ContentType).toBe('object');
    expect(typeof HttpStatus).toBe('object');
    expect(typeof ERROR_CODES).toBe('object');
    expect(typeof codeForStatus).toBe('function');
    expect(typeof isHttpError).toBe('function');
    expect(typeof notFoundHandler).toBe('function');
    expect(typeof Router).toBe('function');
    expect(typeof compose).toBe('function');
    expect(typeof createRouter).toBe('function');
    expect(typeof endpoint).toBe('function');
    expect(typeof acceptQuery).toBe('function');
    expect(typeof NextRushError).toBe('function');
    expect(typeof BadRequestError).toBe('function');
    expect(typeof BadGatewayError).toBe('function');
    expect(typeof ConflictError).toBe('function');
    expect(typeof ForbiddenError).toBe('function');
    expect(typeof GatewayTimeoutError).toBe('function');
    expect(typeof InternalServerError).toBe('function');
    expect(typeof MethodNotAllowedError).toBe('function');
    expect(typeof NotFoundError).toBe('function');
    expect(typeof NotImplementedError).toBe('function');
    expect(typeof ServiceUnavailableError).toBe('function');
    expect(typeof TooManyRequestsError).toBe('function');
    expect(typeof UnauthorizedError).toBe('function');
    expect(typeof UnprocessableEntityError).toBe('function');
    expect(typeof ValidationError).toBe('function');
    expect(typeof createError).toBe('function');
    expect(typeof errorHandler).toBe('function');
    expect(Object.keys(nextrushNodeApi).sort()).toEqual(['createHandler', 'listen', 'serve']);
    expect(Object.keys(nextrushServeApi).sort()).toEqual(['createHandler', 'listen', 'serve']);
    expect(Object.keys(nextrushFetchApi).sort()).toEqual(['DEFAULT_UNIVERSAL_TIMEOUT_MS', 'toFetchHandler']);
  });

  it('exports exactly the intended nextrush/ax runtime symbols', () => {
    expect(Object.keys(nextrushAxApi).sort()).toEqual(
      [
        'CAPABILITIES',
        'CookieJar',
        'aggregateProcessRuns',
        'analyzeSecurityPolicy',
        'batch',
        'benchmark',
        'buildApplicationModel',
        'canonicalJson',
        'classifyStageEpistemicState',
        'compareBenchmarks',
        'computeModelHash',
        'computePlanHash',
        'computeRouteSemanticHash',
        'computeSemanticHash',
        'context',
        'createReceipt',
        'diffModels',
        'doctor',
        'doctorFingerprint',
        'effectBitNames',
        'explain',
        'inspect',
        'inspectCompiledIR',
        'inspectCompiledIRReport',
        'matchExplainPattern',
        'matchesPathPrefix',
        'matrix',
        'middleware',
        'projectRoute',
        'projectStage',
        'projectStandardSchema',
        'sha256Bytes',
        'sha256Hex',
        'snapshot',
        'stageKindName',
        'toSemanticProjection',
        'trace',
        'tree',
        'validateBenchmarkReport',
        'withOverrides',
      ].sort(),
    );
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [
      ApplicationOptions,
      ComposedMiddleware,
      RouterOptions,
      ServeOptions,
      ServerInstance,
      ErrorHandlerOptions,
      HttpErrorOptions,
      ValidationIssue,
      Context,
      Extension,
      ExtensionContext,
      HttpMethod,
      HttpStatusCode,
      Middleware,
      Next,
      RouteHandler,
      RouteMetadata,
      Runtime,
      UniversalFetchHandler,
      UniversalFetchOptions,
      UniversalWebContext,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });

  it('the nextrush/ax type-only surface stays importable from the ax entry', () => {
    type AxSurface = [
      AppOverrides,
      BatchOptions,
      CompiledIRDiagnostic,
      CompiledRouteDiagnostic,
      DoctorOptions,
      ProjectedStandardSchema,
      SecurityAnalysisOptions,
      SemanticAppProjection,
      SemanticRouteProjection,
      SemanticStageProjection,
      SkippedOptimization,
      SkippedOptimizationCode,
      SnapshotReport,
      TraceOptions,
    ];
    expectTypeOf<AxSurface>().not.toBeNever();
  });
});
