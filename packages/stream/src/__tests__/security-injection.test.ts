import { describe, expect, it } from 'vitest';
import { runNDJSONStream, runSSEStream } from '../run';
import { formatSSE } from '../sse-format';

function createMockCtx() {
  const ac = new AbortController();
  const headers: Record<string, string> = {};
  let collectedPromise: Promise<Uint8Array[]> = Promise.resolve([]);
  return {
    signal: ac.signal,
    headers,
    set(field: string, value: string | number | string[]) {
      headers[field] = String(value);
    },
    sendStream(rs: ReadableStream<Uint8Array>) {
      collectedPromise = (async () => {
        const reader = rs.getReader();
        const chunks: Uint8Array[] = [];
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
        }
        return chunks;
      })();
      return collectedPromise.then(() => undefined);
    },
    async collected() {
      const chunks = await collectedPromise;
      const decoder = new TextDecoder();
      let out = '';
      for (const chunk of chunks) out += decoder.decode(chunk, { stream: true });
      return out + decoder.decode();
    },
  };
}

describe('SSE/NDJSON framing — no attacker-controlled event injection (audit-unreviewed-security-surface, 6.1/6.2)', () => {
  it('an attacker-shaped id containing a forged "event:"/blank-line sequence cannot inject a second, fake event', () => {
    const attackerId = 'real-id\n\nevent: malicious-event\ndata: forged-payload';
    const out = formatSSE({ data: 'legit', id: attackerId });

    expect(out).toBe('id: real-idevent: malicious-eventdata: forged-payload\ndata: legit\n\n');
    expect(out.split('\n\n').filter(Boolean)).toHaveLength(1);
  });

  it('an attacker-shaped event field containing CRLF (not just LF) is also fully stripped', () => {
    const out = formatSSE({ data: 'x', event: 'ok\r\ndata: injected\r\n\r\nevent: fake' });
    expect(out).toBe('event: okdata: injectedevent: fake\ndata: x\n\n');
  });

  it('ctx.sse() end-to-end: an attacker-controlled id/event value passed to write() cannot forge an extra event in the wire output', async () => {
    const ctx = createMockCtx();
    const attackerControlled = 'token\nevent: fake-admin-message\ndata: you are now admin';

    await runSSEStream(ctx, async (w) => {
      await w.write({ data: 'real-payload', id: attackerControlled, event: 'legit-event' });
    });

    const wire = await ctx.collected();
    expect(wire).toBe(
      'event: legit-event\nid: tokenevent: fake-admin-messagedata: you are now admin\ndata: real-payload\n\n'
    );
    expect(wire.split('\n\n').filter(Boolean)).toHaveLength(1);
  });

  it('ctx.ndjson() end-to-end: a string value containing a raw newline cannot forge an extra NDJSON line, because JSON.stringify escapes it', async () => {
    const ctx = createMockCtx();
    const attackerControlled = 'line1\nFAKE_JSON_LINE\nline2';

    await runNDJSONStream(ctx, async (w) => {
      await w.write({ message: attackerControlled });
    });

    const wire = await ctx.collected();
    const lines = wire.split('\n').filter(Boolean);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toEqual({ message: attackerControlled });
  });

  it('standalone CR (\\r) inside data cannot inject an extra SSE field', () => {
    const out = formatSSE({ data: 'ok\revent: admin\rdata: pwned' });
    expect(out).not.toContain('\r');
    expect(out).toBe('data: ok\ndata: event: admin\ndata: data: pwned\n\n');
  });

  it('invalid retry values (NaN, Infinity, negative) are omitted instead of emitted verbatim', () => {
    expect(formatSSE({ data: 'x', retry: Number.NaN })).toBe('data: x\n\n');
    expect(formatSSE({ data: 'x', retry: Number.POSITIVE_INFINITY })).toBe('data: x\n\n');
    expect(formatSSE({ data: 'x', retry: -100 })).toBe('data: x\n\n');
  });
});
