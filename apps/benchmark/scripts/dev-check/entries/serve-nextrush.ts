// Wire-benchmark server. Env: PORT, TIMEOUT (0 disables the handler race).
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { serve as serveBun } from '@nextrush/adapter-bun';
import { serve as serveDeno } from '@nextrush/adapter-deno';
import { serve as serveNode } from '@nextrush/adapter-node';
const app = createApp({ router: createRouter() });
app.get('/', (ctx) => ctx.json({ hello: 'world' }));
const port = Number(process.env.PORT);
const opts = process.env.TIMEOUT === '0' ? { port, host: '127.0.0.1', timeout: 0 } : { port, host: '127.0.0.1' };
if (typeof (globalThis as { Deno?: unknown }).Deno !== 'undefined') await serveDeno(app, opts);
else if (typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined') await serveBun(app, opts);
else await serveNode(app, opts);
