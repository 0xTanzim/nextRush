/** Framework definitions for benchmarking */

export const FRAMEWORKS = {
  'raw-node': {
    name: 'Raw Node.js',
    file: 'raw-node.js',
    description: 'Bare http.createServer — zero framework overhead baseline',
    isBaseline: true,
  },
  'nextrush-v4': {
    name: 'NextRush v4',
    file: 'nextrush-v4.js',
    description: 'NextRush v4 with router + conditional body parser',
    isTarget: true,
  },
  'nextrush-v4-class': {
    name: 'NextRush v4 (class)',
    file: 'nextrush-v4-class.js',
    description: 'NextRush v4 class/DI path — @Controller + registerControllers()',
    isTarget: true,
  },
  nextrush: {
    name: 'NextRush v4',
    file: 'nextrush-v4.js',
    description: 'NextRush v4 with router + conditional body parser',
    isTarget: true,
  },
  'nextrush-v3': {
    name: 'NextRush v4',
    file: 'nextrush-v4.js',
    description: 'NextRush v4 with router + conditional body parser (v3 alias)',
    isTarget: true,
  },
  'nextrush-v3-class': {
    name: 'NextRush v4 (class)',
    file: 'nextrush-v4-class.js',
    description: 'NextRush v4 class/DI path — @Controller + registerControllers() (v3 alias)',
    isTarget: true,
  },
  fastify: {
    name: 'Fastify',
    file: 'fastify.js',
    description: 'Fastify 5.x — logger disabled, default config',
  },
  hono: {
    name: 'Hono',
    file: 'hono.js',
    description: 'Hono 4.x via @hono/node-server',
  },
  koa: {
    name: 'Koa',
    file: 'koa.js',
    description: 'Koa 3.x with koa-router and koa-bodyparser',
  },
  express: {
    name: 'Express',
    file: 'express.js',
    description: 'Express 5.x — minimal middleware',
  },
  'nextrush-bun': {
    name: 'NextRush (Bun)',
    file: 'nextrush-bun.js',
    runtime: 'bun',
    description: 'NextRush v4 on Bun native HTTP',
  },
  'hono-bun': {
    name: 'Hono (Bun)',
    file: 'hono-bun.js',
    runtime: 'bun',
    description: 'Hono 4.x on Bun.serve()',
  },
  'elysia-bun': {
    name: 'Elysia (Bun)',
    file: 'elysia-bun.js',
    runtime: 'bun',
    description: 'Elysia on Bun native HTTP',
  },
};

export const DEFAULT_FRAMEWORKS = ['raw-node', 'nextrush-v4', 'fastify', 'hono', 'koa', 'express'];
export const BUN_FRAMEWORKS = ['nextrush-bun', 'hono-bun', 'elysia-bun'];
