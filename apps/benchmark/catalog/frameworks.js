export const FRAMEWORKS = {
  'raw-node': {
    name: 'Raw Node.js',
    file: 'node/raw-node.js',
    runtime: 'node',
    description: 'Bare http.createServer — zero framework overhead baseline',
    isBaseline: true,
    version: { runtime: 'node', label: 'Node' },
  },
  'nextrush-v4': {
    name: 'NextRush v4',
    file: 'node/nextrush-v4.js',
    runtime: 'node',
    description: 'NextRush v4 with router + conditional body parser',
    isTarget: true,
    version: { workspace: true },
  },
  'nextrush-v4-class': {
    name: 'NextRush v4 (class)',
    file: 'node/nextrush-v4-class.js',
    runtime: 'node',
    description: 'NextRush v4 class/DI path — @Controller + registerControllers()',
    isTarget: true,
    version: { workspace: true },
  },
  fastify: {
    name: 'Fastify',
    file: 'node/fastify.js',
    runtime: 'node',
    description: 'Fastify 5.x — logger disabled, default config',
    version: { package: 'fastify' },
  },
  hono: {
    name: 'Hono',
    file: 'node/hono.js',
    runtime: 'node',
    description: 'Hono 4.x via @hono/node-server',
    version: { package: 'hono' },
  },
  koa: {
    name: 'Koa',
    file: 'node/koa.js',
    runtime: 'node',
    description: 'Koa 3.x with koa-router and koa-bodyparser',
    version: { package: 'koa' },
  },
  express: {
    name: 'Express',
    file: 'node/express.js',
    runtime: 'node',
    description: 'Express 5.x — minimal middleware',
    version: { package: 'express' },
  },
  'raw-bun': {
    name: 'Raw Bun',
    file: 'bun/raw-bun.js',
    runtime: 'bun',
    description: 'Bare Bun.serve() — zero framework overhead baseline on Bun',
    isBaseline: true,
    version: { runtime: 'bun', label: 'Bun' },
  },
  'nextrush-bun': {
    name: 'NextRush (Bun)',
    file: 'bun/nextrush-bun.js',
    runtime: 'bun',
    description: 'NextRush v4 on Bun native HTTP',
    isTarget: true,
    version: { workspace: true },
  },
  'hono-bun': {
    name: 'Hono (Bun)',
    file: 'bun/hono-bun.js',
    runtime: 'bun',
    description: 'Hono 4.x on Bun.serve()',
    version: { package: 'hono' },
  },
  'elysia-bun': {
    name: 'Elysia (Bun)',
    file: 'bun/elysia-bun.js',
    runtime: 'bun',
    description: 'Elysia 2.x on Bun native HTTP',
    version: { package: 'elysia' },
  },
};

export const DEFAULT_FRAMEWORKS = ['raw-node', 'nextrush-v4', 'fastify', 'hono', 'koa', 'express'];
export const BUN_FRAMEWORKS = ['raw-bun', 'nextrush-bun', 'hono-bun', 'elysia-bun'];

export function isTargetFramework(id) {
  return FRAMEWORKS[id]?.isTarget === true;
}
