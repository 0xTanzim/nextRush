import { createApp } from '@nextrush/core';
import { createAzureHandler } from '@nextrush/adapter-serverless';
import { app as functions } from '@azure/functions';

const app = createApp();
app.use((ctx) => ctx.json({ ok: true, runtime: 'azure', ts: Date.now() }));

functions.http('api', {
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  authLevel: 'anonymous',
  handler: createAzureHandler(app),
});
