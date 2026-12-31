# Multipart File Uploads and OpenAPI 3.1

Install the packages:

```bash
bun add @nextrush/form-data @nextrush/openapi @nextrush/validation zod
```

## 1. Multipart uploads (`@nextrush/form-data`)

`formData()` parses `multipart/form-data` bodies with Boyer-Moore-Horspool boundary scanning, filename sanitization, prototype-pollution key rejection (`__proto__`, `constructor`, `prototype`), and strict size/count limits. It populates `ctx.state.files` and `ctx.state.fields`.

Keep `MemoryStorage` in portable `src/app.ts` code (zero `node:*` imports, runs on Bun, Node, Deno, and Edge).

```typescript
import { createRouter, BadRequestError } from 'nextrush';
import { formData, MemoryStorage, type FormDataState } from '@nextrush/form-data';

const uploadsRouter = createRouter();

uploadsRouter.post(
  '/avatars',
  formData({
    storage: new MemoryStorage(),
    allowedTypes: ['image/png', 'image/jpeg', 'image/webp'],
    limits: {
      maxFileSize: '5mb',
      maxFiles: 1,
      maxFields: 10,
      maxBodySize: '6mb',
    },
    abortOnError: true,
  }),
  async (ctx) => {
    const { files, fields } = ctx.state as FormDataState;
    const file = files[0];
    if (!file?.buffer) {
      throw new BadRequestError('Missing avatar file', { code: 'AVATAR_REQUIRED' });
    }

    // Upload file.buffer (Uint8Array) to S3 / R2 / GCS with a server-generated key.
    ctx.json(
      {
        filename: file.sanitizedName,
        mimeType: file.mimeType,
        size: file.size,
        alt: fields.alt ?? '',
      },
      201,
    );
  },
);
```

Important upload rules:

- `maxBodySize` (default `'10mb'`) caps peak memory per request because the parser collects the bounded request body before scanning parts. Set `maxBodySize` slightly above `maxFileSize * maxFiles` to allow multipart boundaries and fields.
- Default limits: `maxFileSize: '5mb'`, `maxFiles: 10`, `maxFields: 50`, `maxParts: 100`, `maxFieldSize: '1mb'`, `maxBodySize: '10mb'`.
- Do not mount a JSON `bodyParser()` before `formData()` if it consumes multipart bodies; `formData()` skips non-multipart requests and bodyless methods automatically.
- On error, `formData()` throws `FormDataError` with HTTP status and code (`FILE_TOO_LARGE`, `BODY_SIZE_EXCEEDED`, `FILES_LIMIT_EXCEEDED`, `INVALID_FILE_TYPE`, `INVALID_FIELD_NAME`, `PARSE_ERROR`).
- For large local-disk uploads on Node, Bun, or Deno only (not Edge), import `DiskStorage` from `@nextrush/form-data/disk`:

```typescript
import { formData } from '@nextrush/form-data';
import { DiskStorage } from '@nextrush/form-data/disk';

const diskUpload = formData({
  storage: new DiskStorage({ dest: './uploads' }),
  limits: { maxFileSize: '50mb', maxBodySize: '60mb' },
});
```

`DiskStorage` uses symlink-safe writes (`O_NOFOLLOW`) and rejects generated filenames that escape `dest`. For Edge runtimes or multi-instance production apps, upload `MemoryStorage` buffers or implement a custom `StorageStrategy` targeting object storage.

## 2. OpenAPI 3.1 generation (`@nextrush/openapi`)

`@nextrush/openapi` derives an OpenAPI document from the `validate()` schemas and `endpoint()` metadata your routes already register. No duplicate YAML or decorator descriptions required.

Use `mountOpenApi(app, options)` as the recommended setup. It covers both mounted sub-routers and direct app routes, marks the spec/docs routes as internal visibility, serves `ETag`-cached JSON, and lets you configure `authPolicy` if you want docs protected.

```typescript
import { createApp, createRouter, endpoint } from 'nextrush';
import { validate, validated } from '@nextrush/validation';
import { mountOpenApi } from '@nextrush/openapi';
import { z } from 'zod';

const CreateUserSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(120),
});

const UserSchema = CreateUserSchema.extend({
  id: z.string().uuid(),
});

const app = createApp();
const users = createRouter();

users.post(
  '/',
  validate({ body: CreateUserSchema }),
  endpoint({
    summary: 'Create a user',
    tags: ['Users'],
    responses: { 201: UserSchema },
  }),
  (ctx) => {
    const body = validated.body<z.infer<typeof CreateUserSchema>>(ctx)!;
    ctx.json({ id: crypto.randomUUID(), ...body }, 201);
  },
);

users.get('/internal-check', endpoint({ visibility: 'internal' }), (ctx) => {
  ctx.json({ ok: true });
});

app.route('/users', users);

mountOpenApi(app, {
  info: {
    title: 'Users API',
    version: '1.0.0',
    description: 'User management service',
  },
  servers: [{ url: 'https://api.example.com' }],
  securitySchemes: {
    bearerAuth: {
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
    },
  },
  security: [{ bearerAuth: [] }],
  defaultErrorResponses: true,
  path: '/openapi.json',
  docs: '/docs',
  ui: 'scalar', // 'swagger' (default) | 'scalar' | 'none' | custom renderer
  exclude: ['/internal'],
  enabled: true,
});
```

Key options verified from `@nextrush/openapi`:

- `openapi({ app })` or `openapi({ router })` is also available as middleware if you prefer `app.use(openapi({ app }))` instead of `mountOpenApi(app, ...)`.
- `enabled: false` disables both spec and docs routes (for example, in production when docs are build-time only).
- `ui` accepts `'swagger'` (default), `'scalar'`, `'none'`, or `{ html: (specUrl, ctx) => string }`.
- `assetsBaseUrl` points Swagger/Scalar at self-hosted assets instead of public CDNs.
- `getNonce` (or `ctx.state.cspNonce`) attaches a validated CSP nonce to docs UI inline and external `<script>` tags.
- Default CDN assets for Swagger UI (`swagger-ui-dist@5.31.0`) and Scalar (`@scalar/api-reference@1.40.0`) include pinned SHA-384 SRI `integrity` and `crossorigin="anonymous"` attributes; cross-origin `assetsBaseUrl` origins are automatically allowed in the docs CSP and omit default CDN SRI hashes.
- `defaultErrorResponses: true` adds canonical `nextrush.error.v1` error response schemas (`400` for validated routes, `401` for `authenticated`/`authorized`, `403` for `authorized`, and `415` for `QUERY` routes with `acceptQuery`).
- `authPolicy: 'public'` automatically emits `security: []` when global `security` is configured.
- `exclude` matching is segment-safe (`/admin` excludes `/admin` and `/admin/*`, not `/admin-public`).
- Schema conversion is direction-aware (`input` for `request.*` targets, `output` for `responses`/`responseHeaders`), hoists recursive `"$ref": "#"` and `#/$defs/*` into `components.schemas`, and auto-dispatches Zod v4 (`z.toJSONSchema`), Valibot (`@valibot/to-json-schema`), and ArkType (`.toJsonSchema()`). Pass a custom `toJsonSchema` function for Zod 3.x or custom schema libraries.
- `openapiVersion` defaults to `'3.1.0'` and auto-upgrades to `'3.2.0'` if any `QUERY` route exists.
- `router.all()` omits `requestBody` on `GET`/`HEAD`/`OPTIONS`; forbidden header parameters (`Accept`, `Content-Type`, `Authorization`) are filtered out; `allOf` query/header schemas are decomposed into parameters; unbaked mount prefix param constraints are preserved.
- `nextrush/class` `RouteDocMetadata` has parity for `operationId`, `security`, `requestMediaType`, `responseMediaType`, `responseHeaders`, and `statusCode`.

## 3. Export OpenAPI JSON at build time

Call `generateDocument()` directly in a script or CI job to produce `openapi.json` without starting a server:

```typescript
import { writeFile } from 'node:fs/promises';
import { generateDocument } from '@nextrush/openapi';
import { buildApp } from './src/app.js';

const app = buildApp();
const doc = await generateDocument(app.compile().ir.routes, {
  info: { title: 'Users API', version: '1.0.0' },
  defaultErrorResponses: true,
});

await writeFile('openapi.json', JSON.stringify(doc, null, 2));
```
