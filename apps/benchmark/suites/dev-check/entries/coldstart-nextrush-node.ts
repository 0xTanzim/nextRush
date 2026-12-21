import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { createNodeHandler } from '@nextrush/adapter-node';
const N = Number(process.env.N ?? 25);
const app = createApp({ router: createRouter() });
for (let i = 0; i < N; i++) app.get(`/r${i}/:id`, (ctx) => ctx.json({ i, id: ctx.params.id }));
await app.ready();
const handler = createNodeHandler(app);
console.log(`T=${performance.now().toFixed(2)} RSS=${(process.memoryUsage().rss / 1048576).toFixed(1)} fn=${typeof handler}`);
