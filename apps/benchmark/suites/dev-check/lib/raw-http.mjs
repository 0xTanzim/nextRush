import net from 'node:net';

/**
 * @param {number} port
 * @param {{ method?: string, target: string, headers?: Record<string,string>, body?: string, timeoutMs?: number }} req
 * @returns {Promise<{ status: number, headers: Record<string,string>, body: string, bodyBytes: number, timedOut: boolean }>}
 */
export function rawRequest(port, req) {
  const { method = 'GET', target, headers = {}, body, timeoutMs = 2500 } = req;
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    const chunks = [];
    let done = false;
    const parse = () => {
      const buf = Buffer.concat(chunks);
      const end = buf.indexOf('\r\n\r\n');
      if (end === -1) return null;
      const head = buf.subarray(0, end).toString('latin1').split('\r\n');
      const hdrs = {};
      for (const line of head.slice(1)) {
        const i = line.indexOf(':');
        if (i > 0) hdrs[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
      }
      return { status: Number(head[0].split(' ')[1]) || 0, headers: hdrs, payload: buf.subarray(end + 4) };
    };
    const decodeChunked = (raw) => {
      const parts = [];
      let pos = 0;
      while (pos < raw.length) {
        const lineEnd = raw.indexOf('\r\n', pos);
        if (lineEnd === -1) return null;
        const sizeHex = raw.subarray(pos, lineEnd).toString('ascii').split(';')[0].trim();
        if (!/^[0-9a-fA-F]+$/.test(sizeHex)) return null;
        const size = Number.parseInt(sizeHex, 16);
        if (!Number.isSafeInteger(size) || size < 0) return null;
        pos = lineEnd + 2;
        if (size === 0) {
          const trailerEnd = raw.indexOf('\r\n', pos);
          if (trailerEnd === -1) return null;
          return Buffer.concat(parts);
        }
        if (pos + size + 2 > raw.length) return null;
        if (raw[pos + size] !== 0x0d || raw[pos + size + 1] !== 0x0a) return null;
        parts.push(raw.subarray(pos, pos + size));
        pos += size + 2;
      }
      return null;
    };
    const finish = (timedOut) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      const p = parse();
      if (!p) return resolve({ status: 0, headers: {}, body: '', bodyBytes: 0, timedOut });
      const isChunked = (p.headers['transfer-encoding'] || '').toLowerCase().includes('chunked');
      if (isChunked) {
        const decoded = decodeChunked(p.payload);
        if (decoded === null) {
          return resolve({ status: 0, headers: p.headers, body: '', bodyBytes: 0, timedOut, protocolError: 'malformed_chunked_encoding' });
        }
        return resolve({ status: p.status, headers: p.headers, body: decoded.toString('utf8'), bodyBytes: decoded.length, timedOut });
      }
      resolve({ status: p.status, headers: p.headers, body: p.payload.toString('utf8'), bodyBytes: p.payload.length, timedOut });
    };
    const timer = setTimeout(() => finish(true), timeoutMs);
    socket.on('data', (d) => {
      chunks.push(d);
      const p = parse();
      if (!p) return;
      const len = p.headers['content-length'];
      if (len !== undefined && p.payload.length >= Number(len)) finish(false);
      else if (method === 'HEAD') finish(false);
    });
    socket.on('close', () => finish(false));
    socket.on('error', () => finish(false));
    socket.on('connect', () => {
      const h = { host: `127.0.0.1:${port}`, connection: 'close', ...headers };
      if (body !== undefined) h['content-length'] = String(Buffer.byteLength(body));
      socket.write([`${method} ${target} HTTP/1.1`, ...Object.entries(h).map(([k, v]) => `${k}: ${v}`), '', body ?? ''].join('\r\n'));
    });
  });
}
