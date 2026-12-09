import { createApp } from '@nextrush/core';
import { createVercelHandler } from '@nextrush/adapter-edge';

const app = createApp();
app.use((ctx) => ctx.json({ ok: true, runtime: 'vercel', ts: Date.now() }));

export const GET = createVercelHandler(app);
export const config = { runtime: 'edge' };
