import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import {
  collectRoutesFromApp,
  generateDocument,
  OpenApiConfigError,
} from '../../packages/middleware/openapi/src/generate.ts';
import {
  BadRequestError,
  ForbiddenError,
  HttpError,
  NextRushError,
  errorHandler,
  notFoundHandler,
  toErrorEnvelope,
} from '../../packages/errors/src/index.ts';
import { createApp } from '../../packages/core/src/application.ts';
import { registerCompiler } from '../../packages/core/src/compiler/index.ts';
import { writeDefaultErrorResponse } from '../../packages/core/src/error-handler.ts';
import { createRouter } from '../../packages/router/src/index.ts';
import { UnsupportedQueryMediaTypeError } from '../../packages/router/src/accept-query.ts';
import { unansweredErrorBody } from '../../packages/runtime/src/core.ts';
import {
  SERVICE_UNAVAILABLE_JSON,
  createServiceUnavailableResponse,
} from '../../packages/runtime/src/server.ts';
import { jsonErrorResponse, toFetchHandler } from '../../packages/runtime/src/web.ts';
import { DEFAULT_FORBIDDEN_BODY, GuardForbiddenError } from '../../packages/class/src/pipeline-stages.ts';
import { rateLimit, tieredRateLimit } from '../../packages/middleware/rate-limit/src/index.ts';
import { RateLimitConfigError } from '../../packages/middleware/rate-limit/src/errors.ts';
import { csrf } from '../../packages/middleware/csrf/src/middleware.ts';
import { health } from '../../packages/middleware/health/src/middleware.ts';
import { staticFiles } from '../../packages/middleware/static/src/index.ts';
import { Errors as BodyParserErrors } from '../../packages/middleware/body-parser/src/errors.ts';
import { Errors as FormDataErrors } from '../../packages/middleware/form-data/src/errors.ts';
import { CorsConfigError } from '../../packages/middleware/cors/src/errors.ts';
import { HelmetError } from '../../packages/middleware/helmet/src/errors.ts';
import { TemplateError } from '../../packages/middleware/template/src/errors.ts';
import { createTelemetry } from '../../packages/telemetry/src/index.ts';
import { observe } from '../../packages/observe/src/index.ts';
import { createProfileHandler, createProfiler } from '../../packages/profiler/src/index.ts';
import { StructuredError } from '../../packages/errors/src/structured.ts';
import { ScaffoldError } from '../../packages/create-nextrush/src/errors.ts';
import { cliError } from '../../packages/dev/src/output/cli-output.ts';
import { NodeContext } from '../../packages/adapters/node/src/context.ts';
import type { Context, Logger } from '../../packages/types/src/index.ts';

const REPO_ROOT = join(import.meta.dir, '../..');

interface JsonSchemaProperty {
  readonly type?: string;
  readonly const?: unknown;
}

interface ParsedErrorSchema {
  readonly type?: string;
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, JsonSchemaProperty>>;
}

const appFetch = (a: ReturnType<typeof createApp>, req: Request) => toFetchHandler(a as never)(req);

async function loadParsedOpenApiErrorSchema(): Promise<ParsedErrorSchema> {
  registerCompiler();
  const oracleApp = createApp({ router: createRouter(), logger: SILENT_LOGGER });
  oracleApp.get(
    '/oracle',
    {
      query: {
        '~standard': {
          version: 1,
          vendor: 'oracle',
          validate: (v: unknown) => ({ value: v }),
        },
      },
    },
    (ctx) => ctx.json({ ok: true }),
  );
  await oracleApp.ready();
  const rawDoc = await generateDocument(collectRoutesFromApp(oracleApp), {
    info: { title: 'Conformance Oracle', version: '1.0.0' },
    defaultErrorResponses: true,
  });
  const parsed = JSON.parse(JSON.stringify(rawDoc)) as {
    components?: { schemas?: { NextRushErrorEnvelope?: ParsedErrorSchema } };
  };
  const schema = parsed.components?.schemas?.NextRushErrorEnvelope;
  if (schema === undefined) {
    throw new Error('Generated OpenAPI document is missing components.schemas.NextRushErrorEnvelope');
  }
  return schema;
}

function validateAgainstOpenApiErrorSchema(
  schema: ParsedErrorSchema,
  value: unknown,
  expectedHttpStatus?: number,
): readonly string[] {
  const violations: string[] = [];
  if (schema.type === 'object') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return ['Body is not a JSON object'];
    }
  }
  const record = value as Record<string, unknown>;
  for (const field of schema.required ?? []) {
    if (!Object.hasOwn(record, field) || record[field] === undefined) {
      violations.push(`Missing required field "${field}"`);
    }
  }
  for (const [propName, propSchema] of Object.entries(schema.properties ?? {})) {
    if (!Object.hasOwn(record, propName) || record[propName] === undefined) continue;
    const actual = record[propName];
    if (propSchema.const !== undefined && actual !== propSchema.const) {
      violations.push(`Field "${propName}" expected const ${JSON.stringify(propSchema.const)}, got ${JSON.stringify(actual)}`);
    }
    if (propSchema.type === 'string' && typeof actual !== 'string') {
      violations.push(`Field "${propName}" expected string, got ${typeof actual}`);
    } else if (propSchema.type === 'integer' && (typeof actual !== 'number' || !Number.isInteger(actual))) {
      violations.push(`Field "${propName}" expected integer, got ${JSON.stringify(actual)}`);
    } else if (propSchema.type === 'boolean' && typeof actual !== 'boolean') {
      violations.push(`Field "${propName}" expected boolean, got ${typeof actual}`);
    }
  }
  if (expectedHttpStatus !== undefined && record.status !== expectedHttpStatus) {
    violations.push(`HTTP status ${String(expectedHttpStatus)} disagrees with envelope.status ${JSON.stringify(record.status)}`);
  }
  return violations;
}

const SILENT_LOGGER: Logger = {
  info() {},
  warn() {},
  error() {},
  debug() {},
};

const schema = await loadParsedOpenApiErrorSchema();

describe('Parsed OpenAPI NextRushError schema oracle (runtime conformance)', () => {
  it('parses the generated OpenAPI document and rejects malformed or flat envelopes', () => {
    expect(schema.required).toEqual(['schema', 'error', 'code', 'message', 'status']);
    expect(validateAgainstOpenApiErrorSchema(schema, { error: 'Service Unavailable' }, 503).length).toBeGreaterThan(0);
    expect(
      validateAgainstOpenApiErrorSchema(
        schema,
        { schema: 'nextrush.error.v1', error: 'BadRequest', code: 'BAD_REQUEST', message: 'Missing status' },
        400,
      ).length,
    ).toBeGreaterThan(0);
    expect(
      validateAgainstOpenApiErrorSchema(
        schema,
        { schema: 'nextrush.error.v1', error: 'BadRequest', code: 'BAD_REQUEST', message: 'Float', status: 400.5 },
        400,
      ).length,
    ).toBeGreaterThan(0);
  });

  it('validates runtime responses from core, errors, runtime, and class HTTP emitters', async () => {
    const app = createApp({ router: createRouter(), logger: SILENT_LOGGER });
    app.use(errorHandler({ isProduction: false, includeStack: true }));
    app.get('/bad-request', () => {
      throw new BadRequestError('Invalid email');
    });
    app.get('/boom', () => {
      throw new Error('pg://user:secret@db.internal:5432/prod');
    });
    app.get(
      '/contract',
      {
        query: {
          '~standard': {
            version: 1,
            vendor: 'test',
            validate: () => ({ issues: [{ message: 'q is required', path: ['q'] }] }),
          },
        },
      },
      (ctx) => ctx.json({ ok: true }),
    );
    app.get('/not-found-mw', notFoundHandler('Custom Not Found'));

    const res400 = await appFetch(app, new Request('http://localhost/bad-request'));
    expect(res400.status).toBe(400);
    expect(validateAgainstOpenApiErrorSchema(schema, await res400.json(), 400)).toEqual([]);

    const res500 = await appFetch(app, new Request('http://localhost/boom'));
    expect(res500.status).toBe(500);
    expect(validateAgainstOpenApiErrorSchema(schema, await res500.json(), 500)).toEqual([]);

    const resContract = await appFetch(app, new Request('http://localhost/contract'));
    expect(resContract.status).toBe(400);
    expect(validateAgainstOpenApiErrorSchema(schema, await resContract.json(), 400)).toEqual([]);

    const res404 = await appFetch(app, new Request('http://localhost/definitely-missing'));
    expect(res404.status).toBe(404);
    expect(validateAgainstOpenApiErrorSchema(schema, await res404.json(), 404)).toEqual([]);

    // Production redaction check: 5xx message and stack must never leak.
    const prodApp = createApp({ router: createRouter(), logger: SILENT_LOGGER });
    prodApp.use(errorHandler({ isProduction: true, includeStack: true }));
    prodApp.get('/secret-crash', () => {
      throw new NextRushError('internal secret token=xyz', {
        status: 500,
        code: 'INTERNAL_ERROR',
        expose: true,
      });
    });
    const prodRes = await appFetch(prodApp, new Request('http://localhost/secret-crash'));
    expect(prodRes.status).toBe(500);
    const prodBody = (await prodRes.json()) as Record<string, unknown>;
    expect(validateAgainstOpenApiErrorSchema(schema, prodBody, 500)).toEqual([]);
    expect(prodBody.message).toBe('Internal Server Error');
    expect(prodBody.stack).toBeUndefined();
    expect(JSON.stringify(prodBody)).not.toContain('secret token=xyz');

    // writeDefaultErrorResponse (prod + dev)
    let capturedDefault: unknown;
    let capturedStatus = 200;
    const mockCtx = {
      get status() {
        return capturedStatus;
      },
      set status(v: number) {
        capturedStatus = v;
      },
      json(body: unknown) {
        capturedDefault = body;
      },
    } as unknown as Context;
    writeDefaultErrorResponse(new Error('secret db password'), mockCtx, {
      logger: SILENT_LOGGER,
      isProduction: true,
    });
    expect(validateAgainstOpenApiErrorSchema(schema, capturedDefault, 500)).toEqual([]);
    expect(JSON.stringify(capturedDefault)).not.toContain('secret db password');

    // runtime jsonErrorResponse & unansweredErrorBody parity (same error: 'HttpError' label)
    for (const status of [404, 500, 503]) {
      const resp = jsonErrorResponse(status, status === 404 ? 'Not Found' : status === 503 ? 'Service Unavailable' : 'Internal Server Error');
      const jsonBody = (await resp.json()) as Record<string, unknown>;
      expect(validateAgainstOpenApiErrorSchema(schema, jsonBody, status)).toEqual([]);
      const unanswered = unansweredErrorBody(status);
      expect(validateAgainstOpenApiErrorSchema(schema, unanswered, status)).toEqual([]);
      expect(unanswered.error).toBe(jsonBody.error);
      expect(unanswered.code).toBe(jsonBody.code);
      expect(unanswered.message).toBe(jsonBody.message);
    }

    // runtime load-shedder 503 response & exported SERVICE_UNAVAILABLE_JSON
    const shedRes = createServiceUnavailableResponse();
    expect(shedRes.status).toBe(503);
    expect(validateAgainstOpenApiErrorSchema(schema, await shedRes.json(), 503)).toEqual([]);
    expect(validateAgainstOpenApiErrorSchema(schema, JSON.parse(SERVICE_UNAVAILABLE_JSON), 503)).toEqual([]);

    // class guard forbidden envelopes
    expect(validateAgainstOpenApiErrorSchema(schema, DEFAULT_FORBIDDEN_BODY, 403)).toEqual([]);
    expect(validateAgainstOpenApiErrorSchema(schema, toErrorEnvelope(new GuardForbiddenError('Denied')), 403)).toEqual([]);
  });

  it('validates runtime responses from middleware HTTP emitters (rate-limit, csrf, static, health)', async () => {
    // 1. rateLimit default 429
    const rlApp = createApp({ router: createRouter(), logger: SILENT_LOGGER });
    rlApp.use(rateLimit({ max: 1, window: '1m' }));
    rlApp.get('/ping', (ctx) => ctx.json({ ok: true }));
    expect((await appFetch(rlApp, new Request('http://localhost/ping'))).status).toBe(200);
    const rl429 = await appFetch(rlApp, new Request('http://localhost/ping'));
    expect(rl429.status).toBe(429);
    expect(validateAgainstOpenApiErrorSchema(schema, await rl429.json(), 429)).toEqual([]);

    // 2. tieredRateLimit default 429
    const trlApp = createApp({ router: createRouter(), logger: SILENT_LOGGER });
    trlApp.use(
      tieredRateLimit({
        tiers: { free: { max: 1, window: '1m' } },
        tierResolver: () => 'free',
      }),
    );
    trlApp.get('/ping', (ctx) => ctx.json({ ok: true }));
    expect((await appFetch(trlApp, new Request('http://localhost/ping'))).status).toBe(200);
    const trl429 = await appFetch(trlApp, new Request('http://localhost/ping'));
    expect(trl429.status).toBe(429);
    expect(validateAgainstOpenApiErrorSchema(schema, await trl429.json(), 429)).toEqual([]);

    // 3. csrf default 403
    const csrfApp = createApp({ router: createRouter(), logger: SILENT_LOGGER });
    const protection = csrf({
      secret: 'a-very-long-32-character-secret-key-for-testing',
      sessionBinding: 'none',
      originCheck: false,
    });
    csrfApp.use(protection);
    csrfApp.post('/submit', (ctx) => ctx.json({ ok: true }));
    const csrf403 = await appFetch(csrfApp, new Request('http://localhost/submit', { method: 'POST' }));
    expect(csrf403.status).toBe(403);
    expect(validateAgainstOpenApiErrorSchema(schema, await csrf403.json(), 403)).toEqual([]);

    // 4. static 404 (fallthrough: false)
    const staticApp = createApp({ router: createRouter(), logger: SILENT_LOGGER });
    staticApp.use(staticFiles({ root: join(REPO_ROOT, 'packages/errors/src'), fallthrough: false }));
    const static404 = await appFetch(staticApp, new Request('http://localhost/nonexistent-asset.txt'));
    expect(static404.status).toBe(404);
    expect(validateAgainstOpenApiErrorSchema(schema, await static404.json(), 404)).toEqual([]);

    // 5. health 405
    const healthApp = createApp({ router: createRouter(), logger: SILENT_LOGGER });
    healthApp.use(health().middleware);
    const health405 = await appFetch(healthApp, new Request('http://localhost/livez', { method: 'POST' }));
    expect(health405.status).toBe(405);
    expect(validateAgainstOpenApiErrorSchema(schema, await health405.json(), 405)).toEqual([]);
  });

  it('validates runtime responses from telemetry, observe, profiler, and node stream error emitters', async () => {
    // Telemetry metrics 403 + trace-stream 403
    const tel = createTelemetry({ serviceName: 'conformance-test' });
    const telApp = createApp({ router: createRouter(), logger: SILENT_LOGGER });
    telApp.get('/_nextrush/metrics', tel.metricsHandler({ authorize: () => false }));
    telApp.get('/_nextrush/traces/stream', tel.traceStreamHandler({ authorize: () => false }));

    const m403 = await appFetch(telApp, new Request('http://localhost/_nextrush/metrics'));
    expect(m403.status).toBe(403);
    expect(validateAgainstOpenApiErrorSchema(schema, await m403.json(), 403)).toEqual([]);

    const ts403 = await appFetch(telApp, new Request('http://localhost/_nextrush/traces/stream'));
    expect(ts403.status).toBe(403);
    expect(validateAgainstOpenApiErrorSchema(schema, await ts403.json(), 403)).toEqual([]);

    // Observe endpoints 403 + 400 + 405
    const prof = createProfiler();
    const obs = observe({
      service: 'obs-test',
      endpoints: {
        authorize: (ctx) => ctx.get('x-allow') === '1',
        control: { enabled: true, authorize: (ctx) => ctx.get('x-allow') === '1' },
      },
      profiler: { handler: (opts) => createProfileHandler(prof, opts) },
    });
    const obsApp = createApp({ router: createRouter(), logger: SILENT_LOGGER, telemetry: obs.telemetry });
    await obsApp.ready();

    const obs403 = await appFetch(obsApp, new Request('http://localhost/_nextrush/capabilities'));
    expect(obs403.status).toBe(403);
    expect(validateAgainstOpenApiErrorSchema(schema, await obs403.json(), 403)).toEqual([]);

    const obs400 = await appFetch(obsApp, 
      new Request('http://localhost/_nextrush/control', {
        method: 'POST',
        headers: { 'x-allow': '1', 'content-type': 'application/json' },
        body: 'not-json',
      }),
    );
    expect(obs400.status).toBe(400);
    expect(validateAgainstOpenApiErrorSchema(schema, await obs400.json(), 400)).toEqual([]);

    const obs405 = await appFetch(obsApp, new Request('http://localhost/_nextrush/profile', { headers: { 'x-allow': '1' } }));
    expect(obs405.status).toBe(405);
    expect(validateAgainstOpenApiErrorSchema(schema, await obs405.json(), 405)).toEqual([]);

    // Profiler 403
    const profApp = createApp({ router: createRouter(), logger: SILENT_LOGGER });
    profApp.post('/_nextrush/profile', createProfileHandler(prof, { authorize: () => false }));
    const prof403 = await appFetch(profApp, new Request('http://localhost/_nextrush/profile', { method: 'POST' }));
    expect(prof403.status).toBe(403);
    expect(validateAgainstOpenApiErrorSchema(schema, await prof403.json(), 403)).toEqual([]);

    // NodeContext writeStreamError (INTERNAL_ERROR_JSON) over real loopback HTTP socket
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const nodeCtx = new NodeContext(req, res, { trustProxy: false });
      const failingStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.error(new Error('upstream read failure'));
        },
      });
      nodeCtx.send(failingStream);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = server.address() as { port: number };
      const wireRes = await fetch(`http://127.0.0.1:${String(addr.port)}/stream`);
      expect(wireRes.status).toBe(500);
      expect(validateAgainstOpenApiErrorSchema(schema, await wireRes.json(), 500)).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('validates framework error-class toJSON() serializers and CLI envelopes separately from HTTP emitters', () => {
    const errorSerializers: readonly [string, Record<string, unknown>, number][] = [
      ['HttpError', new HttpError(404, 'Not Found', { expose: true }).toJSON() as unknown as Record<string, unknown>, 404],
      ['ForbiddenError', new ForbiddenError('Denied').toJSON() as unknown as Record<string, unknown>, 403],
      ['UnsupportedQueryMediaTypeError', new UnsupportedQueryMediaTypeError('Unsupported', ['application/json']).toJSON() as unknown as Record<string, unknown>, 415],
      ['BodyParserError', BodyParserErrors.invalidJson('bad').toJSON() as unknown as Record<string, unknown>, 400],
      ['FormDataError', FormDataErrors.filesLimitExceeded(5).toJSON() as unknown as Record<string, unknown>, 413],
      ['OpenApiConfigError', new OpenApiConfigError('OPENAPI_BAD', 'bad', 500).toJSON(), 500],
      ['CorsConfigError', new CorsConfigError('CORS_BAD', 'bad', 500).toJSON(), 500],
      ['RateLimitConfigError', new RateLimitConfigError('RL_BAD', 'bad', 500).toJSON(), 500],
      ['HelmetError', new HelmetError('HELMET_BAD', 'bad', 500).toJSON(), 500],
      ['TemplateError', new TemplateError('TPL_BAD', 'bad', 500).toJSON(), 500],
      ['StructuredError', new StructuredError('NR_STRUCT', 'bad', { status: 400 }).toJSON() as unknown as Record<string, unknown>, 400],
      ['ScaffoldError', new ScaffoldError('NR_SCAFFOLD', 'bad', { status: 400 }).toJSON() as unknown as Record<string, unknown>, 400],
      ['cliError', cliError('NR_CLI', 'bad', { status: 400 }) as unknown as Record<string, unknown>, 400],
    ];

    for (const [label, payload, expectedStatus] of errorSerializers) {
      expect(validateAgainstOpenApiErrorSchema(schema, payload, expectedStatus), label).toEqual([]);
    }
  });

  it('verifies ax-worker loopback fallback and vercel fallback emit canonical envelopes rather than flat strings', () => {
    const axWorkerSrc = readFileSync(join(REPO_ROOT, 'packages/dev/src/app-entry/ax-worker.ts'), 'utf8');
    expect(axWorkerSrc).not.toContain('res.end(JSON.stringify({ error: toErrorEnvelope(err).message }))');
    expect(axWorkerSrc).not.toContain('res.end(JSON.stringify(toErrorEnvelope(err)))');
    const match = /LOOPBACK_INTERNAL_ERROR_JSON\s*=\s*'([^']+)'/.exec(axWorkerSrc);
    expect(match?.[1]).toBeDefined();
    const parsed = JSON.parse(match![1]!) as Record<string, unknown>;
    expect(validateAgainstOpenApiErrorSchema(schema, parsed, 500)).toEqual([]);

    const vercelSrc = readFileSync(join(REPO_ROOT, 'packages/adapters/serverless/src/vercel.ts'), 'utf8');
    expect(vercelSrc).not.toContain("res.end('Internal Server Error')");
    expect(vercelSrc).toContain("res.setHeader('Content-Type', 'application/json')");
    expect(vercelSrc).toContain('JSON.stringify(');
    expect(vercelSrc).toContain('toErrorEnvelope(');
    const vercelEnvelope = toErrorEnvelope(
      new NextRushError('Internal Server Error', {
        code: 'INTERNAL_SERVER_ERROR',
        status: 500,
        severity: 'error',
        retryable: false,
        expose: true,
      })
    );
    expect(
      validateAgainstOpenApiErrorSchema(
        schema,
        vercelEnvelope as unknown as Record<string, unknown>,
        500
      )
    ).toEqual([]);
  });
});
