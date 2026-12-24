import { execSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { connect } from 'node:http2';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '@nextrush/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { serve, type ServerInstance } from '../adapter';

let instance: ServerInstance | undefined;
let cert: string;
let key: string;
let tempDirectory: string;

beforeAll(async () => {
  tempDirectory = await mkdtemp(join(tmpdir(), 'nextrush-http2-limits-'));
  const certPath = join(tempDirectory, 'cert.pem');
  const keyPath = join(tempDirectory, 'key.pem');
  execSync(
    `openssl req -x509 -newkey rsa:2048 -keyout ${keyPath} -out ${certPath} -days 1 -nodes -subj "/CN=localhost"`,
    { stdio: 'pipe' }
  );
  cert = await readFile(certPath, 'utf8');
  key = await readFile(keyPath, 'utf8');
}, 30_000);

afterEach(async () => {
  await instance?.close();
  instance = undefined;
});

afterAll(async () => {
  await rm(tempDirectory, { recursive: true, force: true });
});

function getHttp2Response(
  port: number,
  headers: Record<string, string>,
  bodyPayload?: string,
  endRequest = true
): Promise<{ status: number; body: string; connection?: string; error?: Error; closed: boolean }> {
  const client = connect(`https://localhost:${port}`, { ca: cert, rejectUnauthorized: false });
  return new Promise((resolve, reject) => {
    const request = client.request({ ':path': '/', ':method': 'POST', ...headers });
    let status = 0;
    let body = '';
    let connection: string | undefined;
    request.on('response', (responseHeaders) => {
      status = Number(responseHeaders[':status'] ?? 0);
      connection = responseHeaders.connection?.toString();
    });
    request.on('data', (chunk: Buffer) => {
      body += chunk.toString();
    });
    let streamError: Error | undefined;
    request.on('error', (error) => {
      streamError = error;
    });
    request.on('close', () => {
      client.close();
      resolve({ status, body, connection, error: streamError, closed: request.closed });
    });
    if (bodyPayload !== undefined) request.write(bodyPayload);
    if (endRequest) request.end();
  });
}

describe('Node HTTP/2 request limits and timeout parity', () => {
  it('accepts an HTTP/2 Expect: 100-continue body at the configured size limit', async () => {
    const app = createApp();
    let handlerCalls = 0;
    let receivedBody = '';
    app.use(async (ctx) => {
      handlerCalls += 1;
      receivedBody = await ctx.bodySource.text();
      ctx.json({ ok: true });
    });
    instance = await serve(app, { port: 0, tls: { cert, key }, maxBodySize: 8 });

    const client = connect(`https://localhost:${instance.port}`, {
      ca: cert,
      rejectUnauthorized: false,
    });
    const result = await new Promise<{ interimStatus: number; status: number; body: string }>(
      (resolve, reject) => {
        const request = client.request({
          ':path': '/',
          ':method': 'POST',
          expect: '100-continue',
          'content-length': '8',
        });
        let interimStatus = 0;
        let status = 0;
        let body = '';
        request.on('continue', () => {
          interimStatus = 100;
          request.end('12345678');
        });
        request.on('response', (headers) => {
          status = Number(headers[':status'] ?? 0);
        });
        request.setEncoding('utf8');
        request.on('data', (chunk: string) => {
          body += chunk;
        });
        request.on('error', (error) => {
          client.close();
          reject(error);
        });
        request.on('close', () => {
          client.close();
          resolve({ interimStatus, status, body });
        });
      }
    );

    expect(result.interimStatus).toBe(100);
    expect(result.status).toBe(200);
    expect(JSON.parse(result.body)).toEqual({ ok: true });
    expect(receivedBody).toBe('12345678');
    expect(handlerCalls).toBe(1);
  });

  it('rejects an oversized Expect: 100-continue request before invoking the handler', async () => {
    const app = createApp();
    let handlerCalls = 0;
    app.use((ctx) => {
      handlerCalls += 1;
      ctx.json({ ok: true });
    });
    instance = await serve(app, { port: 0, tls: { cert, key }, maxBodySize: 8 });

    const warnings: string[] = [];
    const onWarning = (warning: Error): void => warnings.push(warning.message);
    process.on('warning', onWarning);
    let response: Awaited<ReturnType<typeof getHttp2Response>>;
    try {
      response = await getHttp2Response(instance.port, {
        expect: '100-continue',
        'content-length': '100',
      }, undefined, false);
    } finally {
      process.off('warning', onWarning);
    }

    expect(response.status).toBe(413);
    expect(response.connection).toBeUndefined();
    expect(response.error).toBeUndefined();
    expect(response.closed).toBe(true);
    expect(warnings).toEqual([]);
    expect(handlerCalls).toBe(0);
  });

  it('times out a hung HTTP/2 handler and closes the stream cleanly', async () => {
    const app = createApp();
    app.use(async () => {
      await new Promise<void>(() => undefined);
    });
    instance = await serve(app, { port: 0, tls: { cert, key }, timeout: 25 });
    const configuredServer = instance.server as ServerInstance['server'] & {
      requestTimeout: number;
      headersTimeout: number;
    };
    expect(configuredServer.timeout).toBe(1_025);
    expect(configuredServer.requestTimeout).toBe(1_025);
    expect(configuredServer.headersTimeout).toBe(60_000);

    const response = await getHttp2Response(instance.port, {});

    expect(response.status).toBe(504);
    expect(response.error).toBeUndefined();
    expect(response.closed).toBe(true);
    expect(JSON.parse(response.body)).toMatchObject({ schema: 'nextrush.error.v1', message: 'Gateway Timeout', status: 504 });
  });

  it('rejects a non-Expect oversized HTTP/2 body with 413 and no Connection header', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      await ctx.bodySource.text();
      ctx.json({ ok: true });
    });
    instance = await serve(app, { port: 0, tls: { cert, key }, maxBodySize: 8 });

    const response = await getHttp2Response(instance.port, {}, 'x'.repeat(16), false);

    expect(response.status).toBe(413);
    expect(response.connection).toBeUndefined();
    expect(response.error).toBeUndefined();
    expect(response.closed).toBe(true);
  });

  it('times out a slow-body HTTP/2 request with 408 and destroys the stream', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      await ctx.bodySource.text();
      ctx.json({ ok: true });
    });
    instance = await serve(app, { port: 0, tls: { cert, key }, timeout: 25 });

    const response = await getHttp2Response(instance.port, {}, undefined, false);

    expect(response.status).toBe(408);
    expect(response.connection).toBeUndefined();
    expect(response.closed).toBe(true);
    expect(JSON.parse(response.body)).toMatchObject({ schema: 'nextrush.error.v1', message: 'Request Timeout', status: 408 });
  });

  it('keeps HTTP/1.1 Expect: 100-continue size rejection behavior', async () => {
    const app = createApp();
    let handlerCalls = 0;
    app.use((ctx) => {
      handlerCalls += 1;
      ctx.json({ ok: true });
    });
    instance = await serve(app, { port: 0, maxBodySize: 8 });

    const response = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const request = httpRequest({ host: '127.0.0.1', port: instance!.port, method: 'POST', path: '/', headers: {
        expect: '100-continue',
        'content-length': '100',
      } }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => { body += chunk; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
        res.on('error', reject);
      });
      request.on('error', reject);
      request.flushHeaders();
    });

    expect(response.status).toBe(413);
    expect(handlerCalls).toBe(0);
  });
});
