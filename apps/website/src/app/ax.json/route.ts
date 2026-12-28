import { appConfig, appEndpoints, toAbsoluteUrl } from '@/config/appConfig';
import { NextResponse } from 'next/server';

export const dynamic = 'force-static';
export const revalidate = false;

const AX_MANIFEST = {
  schema: 'nextrush.ax-manifest.v1',
  version: appConfig.version,
  skillsAudience: 'application-developers',
  runtimePriority: ['bun', 'node>=24', 'edge', 'lambda', 'deno'],
  securityRule: {
    statelessApi:
      'Compose helmet() + cors() + rateLimit() from @nextrush/helmet, @nextrush/cors, and @nextrush/rate-limit for stateless Bearer or API-key APIs.',
    cookieAuthApp:
      'Pass csrf options to security({ csrf: { secret, getSessionIdentifier, allowedOrigins } }) (or explicit sessionBinding: "none") from @nextrush/security; secret must be >= 32 characters and allowedOrigins is required when originCheck is enabled.',
    corsNote:
      'security() composes helmet, cookies, rateLimit, and csrf — mount cors() separately for cross-origin browser access.',
  },
  tracks: {
    functional: {
      skill: 'nextrush-functional',
      llmsBundle: appEndpoints.llmsFunctionalTxt,
      entrypoint: 'nextrush',
      purityRules: [
        'Use createApp(), createRouter(), and (ctx, next) => await next() middleware.',
        'Do not import nextrush/class, @Controller, @Service, @Module, or DI decorators.',
        'Do not mix class controllers into a functional-track project.',
      ],
    },
    class: {
      skill: 'nextrush-class',
      llmsBundle: appEndpoints.llmsClassTxt,
      entrypoint: 'nextrush/class',
      purityRules: [
        'Use @Controller, @Service, @Module, and registerControllers() from nextrush/class.',
        'Declare constructor dependencies with static readonly inject = [...] as const (zero reflect-metadata).',
        'Use singular decorators: @UseGuard, @UseInterceptor, @UseFilter.',
        'Do not scatter raw createRouter() handlers inside a class-track project.',
      ],
    },
  },
  adapters: {
    bun: '@nextrush/adapter-bun',
    node: '@nextrush/adapter-node',
    edge: '@nextrush/adapter-edge',
    serverless: '@nextrush/adapter-serverless',
    deno: '@nextrush/adapter-deno',
    nextjs: '@nextrush/adapter-nextjs',
  },
  errors: {
    nativeSchema: 'nextrush.error.v1',
    catalogUrl: appEndpoints.errorsJson,
    count: 41,
    rfc9457Interop: true,
    rfc9457DocsUrl: toAbsoluteUrl('/docs/errors'),
  },
  cli: {
    commands: [
      'tree',
      'routes',
      'middleware',
      'inspect',
      'doctor',
      'explain',
      'context',
      'request',
      'batch',
      'snapshot',
      'diff',
      'check',
      'benchmark',
      'docs',
      'search',
      'schema',
      'agent-init',
    ],
    schemas: [
      'nextrush.cli.v1',
      'nextrush.error.v1',
      'nextrush.project.v1',
      'nextrush.model.v1',
      'nextrush.explain.v1',
      'nextrush.capability.v1',
      'nextrush.trace.v1',
      'nextrush.batch.v1',
      'nextrush.doctor.v1',
      'nextrush.diff.v1',
      'nextrush.receipt.v1',
      'nextrush.benchmark.v1',
      'nextrush.benchmark-diff.v1',
      'nextrush.benchmark-matrix.v1',
      'nextrush.compiler-report.v1',
    ],
    verifyLoop: [
      'nextrush tree',
      'nextrush doctor',
      'nextrush request /path --trace',
      'nextrush batch steps.json',
      'nextrush check --base HEAD',
    ],
  },
  negativeConstraints: [
    {
      do: 'Pick one track per project: nextrush (Functional) or nextrush/class (Class-Based).',
      dont: 'Mix @Controller/@Service decorators with functional createRouter() handlers in the same project.',
      reason: 'Keeps DI, routing, and agent context bundles unambiguous and prevents unnecessary bundle weight.',
    },
    {
      do: 'Default to Bun via @nextrush/adapter-bun and fall back to Node >= 24 via nextrush serve().',
      dont: 'Assume Node.js is the primary runtime or hand-roll node:http servers.',
      reason: 'NextRush adapters handle graceful shutdown, load shedding, and native route acceleration.',
    },
    {
      do: 'Use ctx.get(name) to read request headers.',
      dont: 'Call ctx.headers.get(name).',
      reason: 'ctx.headers is a plain record, not a Web Headers instance.',
    },
    {
      do: 'Register app.use(errorHandler()) before routes and route mounts.',
      dont: 'Register errorHandler() after app.route(...) or handler definitions.',
      reason: 'Middleware executes in onion order; errors from earlier routes bypass later handlers.',
    },
    {
      do: 'Declare class DI dependencies with static readonly inject = [...] as const.',
      dont: 'Import reflect-metadata or enable emitDecoratorMetadata.',
      reason: 'NextRush DI uses WeakMap stores and static inject tuples with zero external dependencies.',
    },
    {
      do: 'Use singular class decorators: @UseGuard, @UseInterceptor, @UseFilter.',
      dont: 'Use plural NestJS names like @UseGuards, @UseInterceptors, or @UseFilters.',
      reason: 'Those plural decorators do not exist in nextrush/class.',
    },
    {
      do: 'Keep core, router, and portable middleware free of node:*, process, Buffer, Deno, and Bun imports.',
      dont: 'Import node:fs, node:http, or AsyncLocalStorage directly inside portable handlers.',
      reason: 'Breaks Edge Workers and multi-runtime portability.',
    },
    {
      do: 'Use helmet() + cors() + rateLimit() for stateless Bearer APIs, or security({ csrf: { secret, sessionBinding, allowedOrigins } }) for cookie-auth apps.',
      dont: 'Call bare security() with no arguments or assume security() mounts cors().',
      reason: 'security() requires csrf options (secret >= 32 chars, getSessionIdentifier or sessionBinding: "none", and allowedOrigins when originCheck is true) and does not include cors().',
    },
    {
      do: 'Import @nextrush/cls/edge on Edge Workers.',
      dont: 'Import default @nextrush/cls into Edge bundles.',
      reason: 'Default @nextrush/cls imports node:async_hooks.',
    },
    {
      do: 'Branch on error.code from nextrush.error.v1 responses.',
      dont: 'Parse or match error.message strings or hand-roll ad-hoc error JSON.',
      reason: 'Error messages are redacted in production while codes are stable contracts.',
    },
    {
      do: 'Use @nextrush/body-parser or bounded stream helpers for request bodies.',
      dont: 'Call unbounded request.arrayBuffer() on untrusted payloads.',
      reason: 'Bypasses body size limits and exposes the server to memory exhaustion.',
    },
    {
      do: 'Verify live apps with nextrush tree, doctor, request --trace, batch, and check.',
      dont: 'Guess routes, middleware order, or security posture from source text alone.',
      reason: 'AX CLI inspects your live compiled app graph and executes real in-memory requests with deterministic JSON output.',
    },
    {
      do: 'Run conformance checks on every runtime you deploy to.',
      dont: 'Assume a passing Bun run proves Node, Edge, Lambda, or Deno parity.',
      reason: 'Streaming, compression, and platform globals differ across JavaScript engines.',
    },
  ],
  endpoints: {
    ...appEndpoints,
    openapiJson: toAbsoluteUrl('/openapi.json'),
    errorsJson: appEndpoints.errorsJson,
    wellKnownAgentSkills: toAbsoluteUrl('/.well-known/agent-skills/index.json'),
  },
} as const;

export function GET() {
  return NextResponse.json(AX_MANIFEST, {
    headers: {
      'Cache-Control': 'public, max-age=86400, s-maxage=86400',
    },
  });
}
