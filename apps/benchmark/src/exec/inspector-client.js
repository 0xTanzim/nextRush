/**
 * Minimal Chrome DevTools Protocol (CDP) client over the built-in global
 * `WebSocket` (Node >= 21) — connects to a spawned server's `--inspect` port
 * to trigger `HeapProfiler.takeHeapSnapshot` externally, with zero code
 * added to the profiled server file.
 */

const CDP_TIMEOUT_MS = 15_000;

/**
 * @param {number} inspectPort
 * @returns {Promise<string>} the ws:// debugger URL for the target's single page
 */
async function resolveDebuggerUrl(inspectPort) {
  const res = await fetch(`http://127.0.0.1:${inspectPort}/json/list`, {
    signal: AbortSignal.timeout(5000),
  });
  const targets = await res.json();
  if (!targets[0]?.webSocketDebuggerUrl) {
    throw new Error(`No inspector target found on port ${inspectPort}`);
  }
  return targets[0].webSocketDebuggerUrl;
}

/**
 * Opens one CDP session, takes a heap snapshot, and closes the session.
 * Each call opens a fresh connection so before/after snapshots cannot leak
 * event listeners or chunk buffers between calls.
 * @param {number} inspectPort
 * @returns {Promise<string>} the reassembled heap snapshot JSON
 */
export async function takeHeapSnapshot(inspectPort) {
  const url = await resolveDebuggerUrl(inspectPort);
  const ws = new WebSocket(url);

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`CDP connect timed out after ${CDP_TIMEOUT_MS}ms`)), CDP_TIMEOUT_MS);
      timer.unref?.();
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      ws.addEventListener('error', (e) => {
        clearTimeout(timer);
        reject(new Error(`CDP connect failed: ${e.message || 'unknown error'}`));
      }, { once: true });
    });

    const chunks = [];
    const nextId = 1;

    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`CDP heap snapshot timed out after ${CDP_TIMEOUT_MS}ms`)), CDP_TIMEOUT_MS);
      timer.unref?.();
      ws.addEventListener('message', (event) => {
        try {
          const msg = JSON.parse(event.data.toString());
          if (msg.method === 'HeapProfiler.addHeapSnapshotChunk') {
            chunks.push(msg.params.chunk);
          } else if (msg.id === nextId) {
            clearTimeout(timer);
            resolve(chunks.join(''));
          } else if (msg.error) {
            clearTimeout(timer);
            reject(new Error(`CDP error: ${msg.error.message}`));
          }
        } catch (err) {
          clearTimeout(timer);
          reject(err);
        }
      });
      ws.send(JSON.stringify({ id: nextId, method: 'HeapProfiler.takeHeapSnapshot' }));
    });
  } finally {
    try {
      ws.close();
    } catch {
      // ignore close errors on failed socket
    }
  }
}
