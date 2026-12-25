# @nextrush/stage-meta

Lightweight L0 leaf package for middleware metadata, stage kinds, stage effects, security capabilities, canonical auth-policy readers, and `defineMiddleware`.

## Installation

```bash
pnpm add @nextrush/stage-meta
```

## Usage

```typescript
import { defineMiddleware, StageEffects, StageKind } from '@nextrush/stage-meta';

export const requireAuth = defineMiddleware(
  async (ctx, next) => {
    await next();
  },
  {
    name: 'requireAuth',
    category: 'security',
    kind: StageKind.GUARD,
    effects: StageEffects.ENFORCES_AUTHN,
    capabilities: ['authn'],
  }
);
```

## Why a Separate Leaf Package

Middleware packages depend on `@nextrush/stage-meta` without installing or bundling the pipeline execution engine (`@nextrush/stage`).
