import http from 'node:http';
import http2 from 'node:http2';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeContext } from '../context';

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  while (closers.length > 0) {
    const close = closers.pop()!;
    await close();
  }
});

function callFastText(ctx: NodeContext, limit = 4096): Promise<unknown> | undefined {
  return (
    ctx as unknown as {
      _readTextFastWithin: (
        lim: number,
        transform: (text: string) => unknown,
        onReadError: (err: unknown) => never
      ) => Promise<unknown> | undefined;
    }
  )._readTextFastWithin(
    limit,
    (text) => text,
    (err) => {
      throw err;
    }
  );
}

describe('NodeContext fast body reader abort and truncation handling', () => {
  it('omits the close listener on HTTP/1.1 fast body reads while still rejecting on TCP reset', async () => {
    let closeDelta = -1;
    let readErr: Error | undefined;
    let started!: () => void;
    let finished!: () => void;
    const isStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const isFinished = new Promise<void>((resolve) => {
      finished = resolve;
    });

    const server = http.createServer((req, res) => {
      void (async () => {
        const ctx = new NodeContext(req, res);
        const before = req.listenerCount('close');
        const promise = callFastText(ctx);
        closeDelta = req.listenerCount('close') - before;
        started();
        try {
          await promise;
        } catch (err) {
          readErr = err as Error;
        } finally {
          finished();
        }
      })();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    closers.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const port = (server.address() as { port: number }).port;

    const req = http.request({
      host: '127.0.0.1',
      port,
      path: '/rst',
      method: 'POST',
      headers: { 'content-length': '100' },
    });
    req.on('error', () => undefined);
    req.write('partial');
    await isStarted;
    req.destroy();
    await isFinished;

    expect(closeDelta).toBe(0);
    expect(readErr).toBeDefined();
  });

  it('rejects HTTP/2 RST_STREAM NGHTTP2_CANCEL with REQUEST_ABORTED and zero listener leaks', async () => {
    let outcome: string | undefined;
    let closeDelta = -1;
    let dangling = { data: -1, end: -1, error: -1 };
    let started!: () => void;
    let finished!: () => void;
    const isStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const isFinished = new Promise<void>((resolve) => {
      finished = resolve;
    });

    const server = http2.createServer((req, res) => {
      void (async () => {
        const ctx = new NodeContext(
          req as unknown as http.IncomingMessage,
          res as unknown as http.ServerResponse
        );
        const beforeClose = req.listenerCount('close');
        const beforeData = req.listenerCount('data');
        const beforeEnd = req.listenerCount('end');
        const beforeError = req.listenerCount('error');
        const promise = callFastText(ctx);
        closeDelta = req.listenerCount('close') - beforeClose;
        started();
        try {
          const text = await promise;
          outcome = `RESOLVED:${String(text)}`;
        } catch (err) {
          outcome = `REJECTED:${(err as { code?: string }).code ?? (err as Error).message}`;
        } finally {
          dangling = {
            data: req.listenerCount('data') - beforeData,
            end: req.listenerCount('end') - beforeEnd,
            error: req.listenerCount('error') - beforeError,
          };
          finished();
        }
      })();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const client = http2.connect(`http://127.0.0.1:${port}`);
    closers.push(async () => {
      client.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    const stream = client.request({
      ':method': 'POST',
      ':path': '/h2-cancel',
      'content-length': '100',
    });
    stream.on('error', () => undefined);
    stream.write('partial');
    await isStarted;
    await new Promise<void>((resolve) => setTimeout(resolve, 25));
    stream.close(http2.constants.NGHTTP2_CANCEL);
    await isFinished;

    expect(closeDelta).toBe(1);
    expect(outcome).toBe('REJECTED:REQUEST_ABORTED');
    expect(dangling).toEqual({ data: 0, end: 0, error: 0 });
  });

  it('rejects HTTP/2 RST_STREAM NGHTTP2_NO_ERROR instead of resolving a truncated body', async () => {
    let outcome: string | undefined;
    let started!: () => void;
    let finished!: () => void;
    const isStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const isFinished = new Promise<void>((resolve) => {
      finished = resolve;
    });

    const server = http2.createServer((req, res) => {
      void (async () => {
        const ctx = new NodeContext(
          req as unknown as http.IncomingMessage,
          res as unknown as http.ServerResponse
        );
        const promise = callFastText(ctx);
        started();
        try {
          const text = await promise;
          outcome = `RESOLVED:${String(text)}`;
        } catch (err) {
          outcome = `REJECTED:${(err as { code?: string }).code ?? (err as Error).message}`;
        } finally {
          finished();
        }
      })();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const client = http2.connect(`http://127.0.0.1:${port}`);
    closers.push(async () => {
      client.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    const stream = client.request({
      ':method': 'POST',
      ':path': '/h2-no-error',
      'content-length': '100',
    });
    stream.on('error', () => undefined);
    stream.write('partial');
    await isStarted;
    await new Promise<void>((resolve) => setTimeout(resolve, 25));
    stream.close(http2.constants.NGHTTP2_NO_ERROR);
    await isFinished;

    expect(outcome).toBe('REJECTED:REQUEST_ABORTED');
  });

  it('completes multi-chunk UTF-8 fast body reads cleanly when Content-Length is reached', async () => {
    let body = '';
    const server = http.createServer((req, res) => {
      void (async () => {
        const ctx = new NodeContext(req, res);
        body = (await callFastText(ctx)) as string;
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end(body);
      })();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    closers.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const port = (server.address() as { port: number }).port;

    const payload = Buffer.from('{"a":"🚀"}', 'utf8');
    const res = await new Promise<string>((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1',
        port,
        path: '/utf8',
        method: 'POST',
        headers: { 'content-length': String(payload.length) },
      }, (resp) => {
        const chunks: Buffer[] = [];
        resp.on('data', (c: Buffer) => chunks.push(c));
        resp.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      });
      req.on('error', reject);
      req.write(payload.subarray(0, 8));
      setTimeout(() => {
        req.write(payload.subarray(8));
        req.end();
      }, 10);
    });

    expect(res).toBe('{"a":"🚀"}');
    expect(body).toBe('{"a":"🚀"}');
  });
});
