import { Elysia } from 'elysia';
const app = new Elysia().post('/', ({ body }) => ({ ok: Boolean(body) }));
app.listen({ port: Number(process.env.PORT), hostname: '127.0.0.1' });
