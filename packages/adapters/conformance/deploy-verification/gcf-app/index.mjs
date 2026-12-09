import { createApp } from '@nextrush/core';
import { createGoogleHandler } from '@nextrush/adapter-serverless';
import * as functions from '@google-cloud/functions-framework';

const app = createApp();
app.use((ctx) => ctx.json({ ok: true, runtime: 'gcf', ts: Date.now() }));

functions.http('api', createGoogleHandler(app));
