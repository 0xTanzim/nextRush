import { Elysia } from 'elysia';
const app = new Elysia().get('/', () => ({ hello: 'world' }));
console.log(typeof app);
