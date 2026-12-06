import { ExpressBridgeCapabilityError } from './errors';

interface NodeShapedRes {
  setHeader?: unknown;
  end?: unknown;
  headersSent?: unknown;
}

export function isNodeShapedRaw(raw: unknown): boolean {
  const pair = raw as { req?: { on?: unknown }; res?: NodeShapedRes } | null | undefined;
  const req = pair?.req;
  const res = pair?.res;
  return (
    req != null &&
    typeof req.on === 'function' &&
    res != null &&
    typeof res.setHeader === 'function' &&
    typeof res.end === 'function' &&
    typeof res.headersSent === 'boolean'
  );
}

export function assertNodeShapedRaw(raw: unknown): void {
  if (!isNodeShapedRaw(raw)) {
    throw new ExpressBridgeCapabilityError();
  }
}
