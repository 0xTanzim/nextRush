import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { createHandler } from '@nextrush/adapter-bun';

const app = createApp({ router: createRouter() });
app.get('/', (ctx) => ctx.json({ ok: 1 }));
Bun.serve({ port: Number(process.env.PORT), fetch: createHandler(app) });
console.log('listening');
