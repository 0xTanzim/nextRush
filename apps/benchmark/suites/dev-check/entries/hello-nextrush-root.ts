import { createApp } from 'nextrush';
const app = createApp();
app.get('/', (ctx) => ctx.json({ hello: 'world' }));
console.log(typeof app);
