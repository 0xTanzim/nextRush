import { createApp } from 'nextrush';
import { listen } from 'nextrush/node';
const app = createApp();
app.get('/', (ctx) => ctx.json({ hello: 'world' }));
listen(app, 3000);
