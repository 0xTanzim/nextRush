# @nextrush/config

Vendor-agnostic, layered, secret-safe, multi-runtime configuration for NextRush.

## Install

```bash
pnpm add @nextrush/config
```

## Quick Start (Zero Validator Lock-In)

### 1. Zero-Dependency Built-In Field Specs

```ts
import { defineConfig, env } from '@nextrush/config';

export const config = defineConfig({
  NODE_ENV: env.enum(['development', 'test', 'production'], { default: 'development' }),
  PORT: env.port({ default: 3000 }),
  DEBUG: env.bool({ default: false }),
  DATABASE_URL: env.url({ secret: true }),
  JWT_SECRET: env.secret({ minLength: 32 }),
});

console.log(config.PORT); // number (deeply frozen, direct property read)
```

### 2. Any Standard Schema v1 Library (Zod, Valibot, ArkType, Effect, TypeBox)

```ts
import { defineConfig, parseEnvBool } from '@nextrush/config';
import { z } from 'zod';

export const config = defineConfig(
  z.object({
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DEBUG: z.preprocess(parseEnvBool, z.boolean()).default(false),
    JWT_SECRET: z.string().min(32),
  }),
  { secrets: ['JWT_SECRET'] }
);
```

### 3. Custom Validator Function (Joi, Yup, Ajv, Typia, or Plain TypeScript)

```ts
import { defineConfig, parseEnvPort } from '@nextrush/config';

export const config = defineConfig(
  (raw) => ({
    port: parseEnvPort(raw.PORT ?? 3000),
    apiKey: String(raw.API_KEY),
  }),
  { secrets: ['apiKey'] }
);
```

## Multi-File Loading (@nextrush/config/files)

```ts
import { defineConfig, env } from '@nextrush/config';
import { envFiles } from '@nextrush/config/files';

export const config = defineConfig(
  { PORT: env.port({ default: 3000 }), DATABASE_URL: env.url({ secret: true }) },
  { from: envFiles() } // .env -> .env.<NODE_ENV> -> .env.local (skipped in test) -> runtime env
);
```

## Remote Secrets (Async Bootstrap Chaining)

```ts
import { loadConfig, env } from '@nextrush/config';
import { envFiles } from '@nextrush/config/files';

export const config = await loadConfig(
  { SECRET_ARN: env.string(), DB_PASSWORD: env.secret() },
  {
    from: [
      ...envFiles(),
      {
        name: 'aws-secrets-manager',
        kind: 'remote',
        secret: true,
        timeoutMs: 5_000,
        async load({ current, signal }) {
          return fetchRemoteSecrets(String(current.SECRET_ARN), { signal });
        },
      },
    ],
  }
);
```

## Class / DI Integration (@nextrush/config/class or nextrush/config)

```ts
import { Module, Service } from 'nextrush/class';
import { ConfigModule } from '@nextrush/config/class';
import { dbConfig } from './db.config';

@Service()
class UserRepository {
  static readonly inject = [dbConfig] as const;
  private readonly db: typeof dbConfig;
  constructor(db: typeof dbConfig) {
    this.db = db;
  }
}

@Module({
  imports: [ConfigModule.forRoot([dbConfig])], // or { global: false } for strict module encapsulation
  providers: [UserRepository],
})
class AppModule {}
```

For async bootstrap without top-level `await`, declare a token upfront with `createConfigToken<DbConfig>('DB_CONFIG')`, pass `{ token: DB_CONFIG }` to `loadConfig(...)`, and wire it via `await ConfigModule.forRootAsync(...)`.

## Cloudflare Workers / Edge Bindings

```ts
import { defineConfig, env } from '@nextrush/config';

const readEnv = defineConfig.fromBinding({
  API_KEY: env.secret(),
  PORT: env.port({ default: 8787 }),
});

export default {
  fetch(req: Request, cfEnv: Record<string, unknown>) {
    const cfg = readEnv(cfEnv); // WeakMap-memoized per binding object
    return new Response(String(cfg.PORT));
  },
};
```

## Entrypoints

- `@nextrush/config`: Portable core (zero `node:*` imports)
- `@nextrush/config/files`: Node/Bun/Deno `.env` and `.json` file sources
- `@nextrush/config/class`: `createConfigToken`, `provideConfig`, `ConfigModule` (`forRoot` / `forRootAsync`)
- `@nextrush/config/testing`: Zero-FS `createTestConfig` helper

## License

MIT
