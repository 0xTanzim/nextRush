# Error Handling and RFC 9457 Problem Details

Register `errorHandler()` first in your middleware chain so thrown errors turn into consistent JSON responses using the **`nextrush.error.v1`** envelope. NextRush does not emit `application/problem+json` (RFC 9457) by default, so this guide also includes an opt-in wrapper for external clients that require it.

## 1. Throw built-in HTTP errors in your app

Import HTTP errors and `errorHandler` directly from `nextrush`:

```typescript
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  createApp,
  errorHandler,
  notFoundHandler,
} from 'nextrush';

const app = createApp();
app.use(errorHandler({ isProduction: process.env.NODE_ENV === 'production', includeStack: false }));

app.get('/orders/:id', async (ctx) => {
  const order = await findOrder(ctx.params.id);
  if (!order) {
    throw new NotFoundError(`Order ${ctx.params.id} not found`, { code: 'ORDER_NOT_FOUND' });
  }
  if (order.ownerId !== ctx.state.userId) {
    throw new ForbiddenError('You do not have access to this order', { code: 'ORDER_FORBIDDEN' });
  }
  ctx.json(order);
});

app.post('/users', async (ctx) => {
  if (await emailExists(ctx.body.email)) {
    throw new ConflictError('Email is already registered', { code: 'EMAIL_EXISTS' });
  }
  ctx.json(await createUser(ctx.body), 201);
});

app.use(notFoundHandler());
```

For manual field validation outside `@nextrush/validation`, throw `ValidationError.fromField('email', 'Must be a valid email')` or `ValidationError.fromFields({ email: 'Invalid', name: 'Required' })`.

## 2. Create custom domain errors

Extend `NextRushError` for reusable domain failures with stable machine-readable codes:

```typescript
import { NextRushError } from 'nextrush';

export class InsufficientBalanceError extends NextRushError {
  constructor(accountId: string, required: number) {
    super(`Account ${accountId} does not have enough balance`, {
      status: 422,
      code: 'INSUFFICIENT_BALANCE',
      expose: true,
      details: { accountId, required },
      hint: 'Top up the account balance and retry the transfer.',
    });
  }
}
```

## 3. Native response shape (`nextrush.error.v1`)

Thrown errors serialize to:

```json
{
  "schema": "nextrush.error.v1",
  "error": "NotFoundError",
  "code": "ORDER_NOT_FOUND",
  "message": "Order 123 not found",
  "status": 404
}
```

Required fields are `schema`, `error`, `code`, `message`, and `status`. Optional fields include `severity`, `retryable`, `requestId`, `traceId`, `timestamp`, `fix`, `hint`, `docs`, and any extra fields returned by `toJSON()` on exposed errors.

## 4. Production fail-closed redaction

Always pass `isProduction: true` (and `includeStack: false`) to `errorHandler()` in production:

- Any 5xx error or any error with `expose: false` redacts `message` to `'Internal Server Error'` and strips `fix`, `hint`, `docs`, `cause`, `causeChain`, and custom `toJSON()` fields.
- On exposed 4xx errors, `cause` and `causeChain` are stripped in production.
- Stack traces are never emitted when `isProduction: true`.

## 5. Opt-in RFC 9457 Problem Details (`application/problem+json`)

Use `toErrorEnvelope` from `@nextrush/errors` (not `nextrush`) when an external client or partner API requires `application/problem+json`.

```bash
bun add @nextrush/errors
```

### Shared helper

```typescript
import { ValidationError, type Context } from 'nextrush';
import { toErrorEnvelope } from '@nextrush/errors';

interface InvalidParam {
  name: string;
  reason: string;
}

interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  retryable?: boolean;
  retry_after?: number;
  invalid_params?: InvalidParam[];
  suggested_fix?: string;
}

function toJsonPointer(path: string | undefined): string {
  if (!path) return '';
  return path.startsWith('/') ? path : `/${path.replaceAll('.', '/')}`;
}

export function buildProblemDetails(
  error: unknown,
  ctx: Context,
  options: { isProduction: boolean; baseTypeUrl?: string },
): ProblemDetails {
  const env = toErrorEnvelope(error, {
    isProduction: options.isProduction,
    traceId: ctx.get('x-trace-id'),
  });
  const base = options.baseTypeUrl ?? 'https://api.example.com/problems';
  const problem: ProblemDetails = {
    type: `${base}/${encodeURIComponent(env.code.toLowerCase())}`,
    title: env.error,
    status: env.status,
    detail: env.message,
    instance: ctx.path,
  };

  if (env.retryable !== undefined) problem.retryable = env.retryable;

  const retryHeader = (error as { headers?: Record<string, string> })?.headers?.['Retry-After'];
  if (retryHeader !== undefined && /^\d+$/.test(retryHeader)) {
    problem.retry_after = Number(retryHeader);
  }

  if (error instanceof ValidationError && error.issues.length > 0) {
    problem.invalid_params = error.issues.map((issue) => ({
      name: toJsonPointer(issue.path),
      reason: issue.message,
    }));
  }

  if (!options.isProduction && env.fix !== undefined) {
    problem.suggested_fix = env.fix;
  }

  return problem;
}

export function sendProblem(ctx: Context, problem: ProblemDetails): void {
  ctx.status = problem.status;
  ctx.set('content-type', 'application/problem+json');
  ctx.send(JSON.stringify(problem), problem.status);
}
```

### Functional middleware wrapper

Register outermost so downstream errors render as `application/problem+json`:

```typescript
import type { Middleware } from 'nextrush';

export function problemDetails(options: { isProduction: boolean; baseTypeUrl?: string }): Middleware {
  return async (ctx, next) => {
    try {
      await next();
    } catch (err) {
      sendProblem(ctx, buildProblemDetails(err, ctx, options));
    }
  };
}
```

### Class `@Catch` filter wrapper

```typescript
import type { Context } from 'nextrush';
import { Catch, type ExceptionFilter } from 'nextrush/class';

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  constructor(private readonly isProduction: boolean) {}

  catch(error: unknown, ctx: Context): void {
    sendProblem(ctx, buildProblemDetails(error, ctx, { isProduction: this.isProduction }));
  }
}
```
