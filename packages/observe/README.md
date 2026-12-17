# @nextrush/observe

Observability meta-package for NextRush. Owns `observe()` and `ObserveModule`, and re-exports `@nextrush/telemetry`, `@nextrush/otel`, and `@nextrush/profiler` behind tree-shakeable subpaths.

```ts
import { createApp } from 'nextrush';
import { observe } from '@nextrush/observe';

const app = createApp({ telemetry: observe('my-api') });
```

## Subpaths

| Import | Provides |
| --- | --- |
| `@nextrush/observe` | `observe()`, `ObserveModule`, tracer helpers, telemetry core re-exports |
| `@nextrush/observe/otel` | `@nextrush/otel` |
| `@nextrush/observe/profiler` | `@nextrush/profiler` |
| `@nextrush/observe/cls` | `@nextrush/telemetry/cls` |
| `@nextrush/observe/diagnostics` | `@nextrush/telemetry/diagnostics` |
| `@nextrush/observe/worker` | `@nextrush/telemetry/worker` |

Power users can still install `@nextrush/telemetry`, `@nextrush/otel`, or `@nextrush/profiler` alone.
