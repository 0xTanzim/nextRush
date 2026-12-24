import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CompiledRouteIR, HttpMethod, ParamDescriptorIR, RouteMetadata, StandardSchemaV1 } from '@nextrush/types';
import { generateDocument } from '@nextrush/openapi';
import { z } from 'zod';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../public/openapi.json');

const User = z.object({
  id: z.string().describe('Stable unique identifier'),
  name: z.string(),
  email: z.email(),
  createdAt: z.iso.datetime(),
});
const CreateUser = z.object({ name: z.string().min(1), email: z.email() });
const LoginBody = z.object({ email: z.email(), password: z.string().min(8) });
const Token = z.object({ token: z.string(), expiresIn: z.number() });
const ErrorResponse = z.object({ error: z.string(), status: z.number() });

const s = (schema: z.ZodType) => schema as unknown as StandardSchemaV1;

const routes: CompiledRouteIR[] = [];
const noop = () => undefined;

function route(
  method: HttpMethod,
  routePath: string,
  metadata: RouteMetadata
): void {
  const rawSegments = routePath.split('/').filter(Boolean);
  const staticSegments: (string | null)[] = [];
  const params: ParamDescriptorIR[] = [];
  for (let i = 0; i < rawSegments.length; i++) {
    const seg = rawSegments[i]!;
    if (seg.startsWith(':')) {
      staticSegments.push(null);
      params.push({ name: seg.slice(1), segmentIndex: i });
    } else {
      staticSegments.push(seg);
    }
  }
  routes.push({
    id: routes.length,
    method,
    pattern: routePath,
    staticSegments,
    params,
    isWildcard: false,
    allowHeader: method,
    caps: 0,
    executionTier: 'tier1-onion',
    stages: [],
    handler: noop,
    metadata,
    autoHead: false,
  });
}

route('GET', '/health', {
    summary: 'Liveness probe',
    description: 'Returns `{ status: "ok" }` when the service is up.',
    tags: ['System'],
    responses: { 200: s(z.object({ status: z.literal('ok') })) },
  }),
  route('GET', '/users', {
    summary: 'List users',
    tags: ['Users'],
    responses: { 200: s(z.array(User)) },
  }),
  route('POST', '/users', {
    summary: 'Create a user',
    tags: ['Users'],
    request: { body: s(CreateUser) },
    responses: { 201: s(User), 400: s(ErrorResponse) },
  }),
  route('GET', '/users/:id', {
    summary: 'Get a user by id',
    tags: ['Users'],
    responses: { 200: s(User), 404: s(ErrorResponse) },
  }),
  route('PUT', '/users/:id', {
    summary: 'Update a user',
    tags: ['Users'],
    request: { body: s(CreateUser) },
    responses: { 200: s(User), 404: s(ErrorResponse) },
  }),
  route('DELETE', '/users/:id', {
    summary: 'Delete a user',
    tags: ['Users'],
    responses: { 404: s(ErrorResponse) },
  }),
  route('POST', '/auth/login', {
    summary: 'Log in',
    description: 'Exchange credentials for a bearer token.',
    tags: ['Auth'],
    request: { body: s(LoginBody) },
    responses: { 200: s(Token), 401: s(ErrorResponse) },
  });

async function main() {
  const doc = await generateDocument(routes, {
    info: {
      title: 'NextRush Example API',
      version: '1.0.0',
      description:
        'A representative OpenAPI 3.1 document generated at build time from real ' +
        'NextRush route metadata via `@nextrush/openapi` — the same `generateDocument()` ' +
        'your own app uses. It illustrates the interactive reference; it is not a live service.',
    },
    toJsonSchema: (schema) =>
      z.toJSONSchema(schema as unknown as z.ZodType, { target: 'openapi-3.0' }),
  });

  mkdirSync(path.dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(doc, null, 2)}\n`);

  const pathCount = Object.keys((doc.paths as Record<string, unknown>) ?? {}).length;
  console.log(`[openapi] wrote ${OUT} — openapi ${doc.openapi as string}, ${pathCount} paths`);
}

main().catch((err) => {
  console.error('[openapi] generation failed:', err);
  process.exit(1);
});
