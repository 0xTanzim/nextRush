import { createApp, createRouter, serve } from 'nextrush';

console.log('legacy-entry stdout noise during import');

const router = createRouter();
router.get('/legacy-ping', (ctx) => {
  console.log('legacy handler debug line');
  return ctx.json({ legacy: true });
});

const legacyApp = createApp({ router });
await serve(legacyApp, { port: 4101 });
