import 'reflect-metadata';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Body,
  Catch,
  Controller,
  Get,
  Headers,
  HttpCode,
  Injectable,
  Module,
  Param,
  Post,
  Query,
  Res,
  UseInterceptors,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import { KEEP_ALIVE_TIMEOUT_MS, LISTEN_BACKLOG, LISTEN_HOST, MAX_BODY_BYTES } from '../../constants.js';
import {
  ERROR_BODY,
  ERROR_MESSAGE,
  HELLO_WORLD,
  JSON_USER,
  LARGE_JSON,
  MIDDLEWARE_BODY,
  MIDDLEWARE_HEADERS,
  REALISTIC_MW_HEADERS,
  headersResponse,
  mwHeaderValue,
  postUserResponse,
  realisticApiResponse,
  searchResponse,
  userById,
} from '../_shared/payloads.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const STATIC_BENCH_PATH = join(__dirname, '..', '..', '..', 'public', 'static', 'bench.txt');
const PORT = parseInt(process.env.PORT || '8080', 10);

function applyMethod(decorator, target, methodName) {
  const descriptor = Object.getOwnPropertyDescriptor(target.prototype, methodName);
  decorator(target.prototype, methodName, descriptor);
}

function applyParam(decorator, target, methodName, index) {
  decorator(target.prototype, methodName, index);
}

function makeHeaderInterceptor(header) {
  class HeaderInterceptor {
    intercept(context, next) {
      const res = context.switchToHttp().getResponse();
      res.setHeader(header.name, mwHeaderValue(header));
      return next.handle();
    }
  }
  Injectable()(HeaderInterceptor);
  return HeaderInterceptor;
}

const headerInterceptors = MIDDLEWARE_HEADERS.map(makeHeaderInterceptor);
const realisticInterceptors = REALISTIC_MW_HEADERS.map(makeHeaderInterceptor);

class BenchExceptionFilter {
  catch(exception, host) {
    const res = host.switchToHttp().getResponse();
    const rawStatus = typeof exception?.getStatus === 'function' ? exception.getStatus() : exception?.status;
    const status = typeof rawStatus === 'number' && rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
    res.status(status).json(status === 413 ? { error: 'Payload Too Large' } : ERROR_BODY);
  }
}
Catch()(BenchExceptionFilter);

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

  createUser(data) {
    return postUserResponse(data);
  }

  realisticApi(tenantId, orderId, include, currency, auth, requestId) {
    return realisticApiResponse(tenantId, orderId, include, currency, Boolean(auth), requestId);
  }

  middlewareStack() {
    return MIDDLEWARE_BODY;
  }

  errorRoute() {
    throw new Error(ERROR_MESSAGE);
  }

  async staticFile(res) {
    const data = await readFile(STATIC_BENCH_PATH);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.status(200).send(data);
  }

  eluSample() {
    return performance.eventLoopUtilization();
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
applyMethod(Post('/users'), BenchController, 'createUser');
applyMethod(HttpCode(200), BenchController, 'createUser');
applyMethod(Get('/api/v1/tenants/:tenantId/orders/:orderId'), BenchController, 'realisticApi');
applyMethod(UseInterceptors(...realisticInterceptors), BenchController, 'realisticApi');
applyMethod(Get('/middleware'), BenchController, 'middlewareStack');
applyMethod(UseInterceptors(...headerInterceptors), BenchController, 'middlewareStack');
applyMethod(Get('/error'), BenchController, 'errorRoute');
applyMethod(Get('/static/bench.txt'), BenchController, 'staticFile');

applyParam(Param('id'), BenchController, 'getUserById', 0);
applyParam(Param('p0'), BenchController, 'highParams', 0);
applyParam(Param('p7'), BenchController, 'highParams', 1);
applyParam(Param('id'), BenchController, 'getUnicodeUser', 0);
applyParam(Headers('x-request-id'), BenchController, 'headers', 0);
applyParam(Headers('user-agent'), BenchController, 'headers', 1);
applyParam(Query('q'), BenchController, 'search', 0);
applyParam(Query('limit'), BenchController, 'search', 1);
applyParam(Body(), BenchController, 'createUser', 0);
applyParam(Param('tenantId'), BenchController, 'realisticApi', 0);
applyParam(Param('orderId'), BenchController, 'realisticApi', 1);
applyParam(Query('include'), BenchController, 'realisticApi', 2);
applyParam(Query('currency'), BenchController, 'realisticApi', 3);
applyParam(Headers('authorization'), BenchController, 'realisticApi', 4);
applyParam(Headers('x-request-id'), BenchController, 'realisticApi', 5);
applyParam(Res(), BenchController, 'staticFile', 0);

Controller()(BenchController);

class BenchModule {}
Module({ controllers: [BenchController] })(BenchModule);

const app = await NestFactory.create(BenchModule, new NodeAdapter({ bodyLimit: MAX_BODY_BYTES }), { logger: false });
app.useGlobalFilters(new BenchExceptionFilter());
await app.init();

const server = app.getHttpServer();
server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
await new Promise((resolve) => {
  server.listen({ port: PORT, host: LISTEN_HOST, backlog: LISTEN_BACKLOG }, resolve);
});
console.log(`NestJS 12 (NodeAdapter) listening on http://${LISTEN_HOST}:${PORT}`);

const shutdown = async () => {
  await app.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
