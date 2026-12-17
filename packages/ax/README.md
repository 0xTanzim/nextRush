# @nextrush/ax

Agent Experience engine for NextRush: application model, doctor/explain, trace/batch, and benchmark.

```ts
import { createApp } from 'nextrush';
import { buildApplicationModel, doctor, trace } from '@nextrush/ax';

const app = createApp();
const model = buildApplicationModel(app);
```

Optional ergonomic re-export: `nextrush/ax` (peer `@nextrush/ax`).
