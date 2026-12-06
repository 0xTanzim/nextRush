import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@nextrush/adapter-node';
import { json } from '@nextrush/body-parser';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { createSendFile } from '@nextrush/static';
import { LISTEN_HOST } from '../../config/constants.js';
import {
  Body,
  Controller,
  Ctx,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  registerControllers,
  Service,
  UseInterceptor,
} from '@nextrush/class';

import {
  ERROR_BODY,
  ERROR_MESSAGE,
  HELLO_WORLD,
  JSON_USER,
  LARGE_JSON,
  MIDDLEWARE_BODY,
  MIDDLEWARE_HEADERS,
  SEND_OBJECT_BODY,
  deepRoute,
  headersResponse,
  largePostResponse,
  mwHeaderValue,
  postUserResponse,
  searchResponse,
  userById,
} from '../_shared/payloads.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = parseInt(process.env.PORT || '8080', 10);

function applyMethod(decoratorFactory, target, methodName) {
  const descriptor = Object.getOwnPropertyDescriptor(target.prototype, methodName);
  decoratorFactory(target.prototype, methodName, descriptor);
}

function applyParam(decoratorFactory, target, methodName, index) {
  decoratorFactory(target.prototype, methodName, index);
}

function makeHeaderInterceptor(header) {
  class HeaderInterceptor {
    async intercept(ctx, next) {
      ctx.set(header.name, mwHeaderValue(header));
      return next();
    }
  }
  Service()(HeaderInterceptor);
  return HeaderInterceptor;
}

const headerInterceptors = MIDDLEWARE_HEADERS.map(makeHeaderInterceptor);

class BenchController {
  helloWorld() {
    return HELLO_WORLD;
  }

  jsonResponse() {
    return JSON_USER;
  }

  largeJson() {
    return LARGE_JSON;
  }

  getUserById(id) {
    return userById(id);
  }

  highParams(p0, p7) {
    return { p0, p7, count: 8 };
  }

  getUnicodeUser(id) {
    return userById(id);
  }

  search(q, limit) {
    return searchResponse(q, limit);
  }

  headers(requestId, userAgent) {
    return headersResponse(requestId, userAgent);
  }

  getDeepRoute(orgId, teamId, memberId) {
    return deepRoute(orgId, teamId, memberId);
  }

  createUser(data) {
    return postUserResponse(data);
  }

  sendObject() {
    return SEND_OBJECT_BODY;
  }

  largePost(body) {
    const itemCount = Array.isArray(body?.items) ? body.items.length : 0;
    return largePostResponse(itemCount);
  }

  middlewareStack() {
    return MIDDLEWARE_BODY;
  }

  errorRoute() {
    throw new Error(ERROR_MESSAGE);
  }

  empty(ctx) {
    ctx.status = 204;
    ctx.send();
  }
}

applyMethod(Get('/'), BenchController, 'helloWorld');
applyMethod(Get('/json'), BenchController, 'jsonResponse');
applyMethod(Get('/large-json'), BenchController, 'largeJson');
applyMethod(Get('/users/:id'), BenchController, 'getUserById');
applyMethod(Get('/hp/:p0/:p1/:p2/:p3/:p4/:p5/:p6/:p7'), BenchController, 'highParams');
applyMethod(Get('/users/🚀/বাংলা/:id'), BenchController, 'getUnicodeUser');
applyMethod(Get('/headers'), BenchController, 'headers');
applyMethod(Get('/search'), BenchController, 'search');
applyMethod(
  Get('/api/v1/orgs/:orgId/teams/:teamId/members/:memberId'),
  BenchController,
  'getDeepRoute'
);
applyMethod(Post('/users', { middleware: [json()] }), BenchController, 'createUser');
applyMethod(Get('/send-object'), BenchController, 'sendObject');
applyMethod(
  Post('/large-post', { middleware: [json({ limit: '5mb' })] }),
  BenchController,
  'largePost'
);
applyMethod(Get('/middleware'), BenchController, 'middlewareStack');
applyMethod(Get('/error'), BenchController, 'errorRoute');
applyMethod(Get('/empty'), BenchController, 'empty');
applyMethod(HttpCode(204), BenchController, 'empty');

applyParam(Param('id'), BenchController, 'getUserById', 0);
applyParam(Param('p0'), BenchController, 'highParams', 0);
applyParam(Param('p7'), BenchController, 'highParams', 1);
applyParam(Param('id'), BenchController, 'getUnicodeUser', 0);
applyParam(Header('x-request-id'), BenchController, 'headers', 0);
applyParam(Header('user-agent'), BenchController, 'headers', 1);
applyParam(Query('q'), BenchController, 'search', 0);
applyParam(Query('limit'), BenchController, 'search', 1);
applyParam(Param('orgId'), BenchController, 'getDeepRoute', 0);
applyParam(Param('teamId'), BenchController, 'getDeepRoute', 1);
applyParam(Param('memberId'), BenchController, 'getDeepRoute', 2);
applyParam(Body(), BenchController, 'createUser', 0);
applyParam(Body(), BenchController, 'largePost', 0);
applyParam(Ctx(), BenchController, 'empty', 0);

for (const interceptor of headerInterceptors) {
  applyMethod(UseInterceptor(interceptor), BenchController, 'middlewareStack');
}
Controller('/')(BenchController);

const app = createApp({ router: createRouter() });

const sendFile = createSendFile({ root: join(__dirname, '..', '..', 'public', 'static') });
app.get('/static/*', async (ctx) => {
  const served = await sendFile(ctx, ctx.params['*'] ?? '');
  if (!served) {
    ctx.status = 404;
    ctx.json({ error: 'Not Found' });
  }
});

if (process.env.ENABLE_ELU_SAMPLE === '1') {
  app.get('/__elu-sample', (ctx) => ctx.json(performance.eventLoopUtilization()));
}

registerControllers(app, [BenchController]);

app.setErrorHandler((_err, ctx) => {
  ctx.status = 500;
  ctx.json(ERROR_BODY);
});

const serverInstance = await serve(app, { port: PORT, host: LISTEN_HOST });
console.log(`NextRush v4 (class) listening on http://${LISTEN_HOST}:${PORT}`);

const shutdown = async () => {
  if (serverInstance) await serverInstance.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
