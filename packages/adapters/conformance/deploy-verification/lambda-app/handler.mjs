import { createApp } from '@nextrush/core';
import { createLambdaHandler } from '@nextrush/adapter-serverless';

const app = createApp();
app.use((ctx) => ctx.json({ ok: true, runtime: 'lambda', ts: Date.now() }));

export const handler = createLambdaHandler(app);
