import { describe, expect, it } from 'vitest';
import { azure, gcf } from '../index';
import { v2FromResponse } from '../mappers/_v2';

function makeMultiCookieResponse(body: BodyInit | null, headersInit: [string, string][], status = 200): Response {
  const headers = new Headers();
  for (const [k, v] of headersInit) headers.append(k, v);
  return new Response(body, { status, headers });
}

describe('serverless mapper response serialization preserves exact shape and multi-cookie headers', () => {
  const cases = [
    { name: 'v2', statusKey: 'statusCode' as const, fromResponse: (r: Response) => v2FromResponse(r) },
    { name: 'azure', statusKey: 'status' as const, fromResponse: (r: Response) => azure.fromResponse(r, {} as never) },
    { name: 'gcf', statusKey: 'statusCode' as const, fromResponse: (r: Response) => gcf.fromResponse(r, {} as never) },
  ];

  it.each(cases)('$name extracts multiple set-cookie headers separately into cookies and uses null-prototype headers', async ({ statusKey, fromResponse }) => {
    const res = makeMultiCookieResponse(
      JSON.stringify({ ok: true }),
      [
        ['content-type', 'application/json'],
        ['x-custom', 'alpha'],
        ['set-cookie', 'a=1; Path=/'],
        ['set-cookie', 'b=2; HttpOnly'],
      ],
      201
    );

    const out = (await fromResponse(res)) as unknown as Record<string, unknown>;
    expect(out[statusKey]).toBe(201);
    expect(Object.getPrototypeOf(out.headers)).toBeNull();
    expect(out.headers).toEqual({
      'content-type': 'application/json',
      'x-custom': 'alpha',
    });
    expect(out.cookies).toEqual(['a=1; Path=/', 'b=2; HttpOnly']);
    expect(out.body).toBe('{"ok":true}');
    expect(out.isBase64Encoded).toBe(false);
    expect(Object.keys(out)).toEqual([statusKey, 'headers', 'cookies', 'body', 'isBase64Encoded']);
  });

  it.each(cases)('$name omits cookies key when no set-cookie header is present and base64-encodes binary bodies', async ({ statusKey, fromResponse }) => {
    const bytes = new Uint8Array([0, 1, 2, 253, 254, 255]);
    const res = makeMultiCookieResponse(bytes, [['content-type', 'application/octet-stream']], 200);

    const out = (await fromResponse(res)) as unknown as Record<string, unknown>;
    expect(out[statusKey]).toBe(200);
    expect('cookies' in out).toBe(false);
    expect(out.isBase64Encoded).toBe(true);
    expect(out.body).toBe(Buffer.from(bytes).toString('base64'));
    expect(Object.keys(out)).toEqual([statusKey, 'headers', 'body', 'isBase64Encoded']);
  });

  it.each(cases)('$name handles null and empty binary bodies as empty non-base64 strings', async ({ fromResponse }) => {
    const emptyNull = await fromResponse(new Response(null, { status: 204 }));
    expect(emptyNull.body).toBe('');
    expect(emptyNull.isBase64Encoded).toBe(false);

    const emptyBytes = await fromResponse(
      new Response(new Uint8Array(0), { status: 200, headers: { 'content-type': 'application/octet-stream' } })
    );
    expect(emptyBytes.body).toBe('');
    expect(emptyBytes.isBase64Encoded).toBe(false);
  });
});
