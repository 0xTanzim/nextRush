import { serve } from 'nextrush/serve';
import { app } from './app.js';

export { app };

await serve(app, { port: 4100 });
