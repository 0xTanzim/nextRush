# Continuation-Local Storage (`nextrush/cls` / `@nextrush/cls`)

Use `@nextrush/cls` (or the `nextrush/cls` subpath) for per-request ambient state across services, repositories, and middleware without manually threading `ctx` through every function signature.

## Install

```bash
pnpm add @nextrush/cls
# or on v5 beta:
pnpm add nextrush@beta @nextrush/cls@beta
```

## Functional Usage (`createClsStore` + `clsMiddleware`)

```ts
import { createApp } from 'nextrush';
import { toFetchHandler } from 'nextrush/fetch';
import { createClsStore, clsMiddleware } from 'nextrush/cls';

interface RequestState {
  requestId: string;
  userId?: string;
}

const cls = createClsStore<RequestState>();
const app = createApp();

app.use(
  clsMiddleware(cls, {
    setup: (store, ctx) => {
      store.set('requestId', ctx.get('x-request-id') ?? crypto.randomUUID());
    },
  })
);

function getCurrentRequestId(): string {
  return cls.get('requestId');
}

app.get('/whoami', (ctx) => ctx.json({ requestId: getCurrentRequestId() }));

export default { fetch: toFetchHandler(app) };
```

## Class-Based Usage (`ClsModule`)

```ts
import { Module } from 'nextrush/class';
import { ClsModule } from 'nextrush/cls';

@Module({
  imports: [ClsModule.forRoot({ global: true })],
})
export class AppModule {}
```

## Key Exports (`packages/cls/src/index.ts`)

- `createClsStore`, `clsMiddleware`, `ClsModule`, `CLS_STORE`, `createClsDecorator`
- `isClsSupported` — capability check for runtimes with `AsyncLocalStorage`
- Errors: `ClsError`, `ClsUnsupportedRuntimeError`, `ClsContextNotActiveError`
