export interface JsonScanResult {
  readonly depthExceeded: boolean;
  readonly maxDepthSeen: number;
  readonly hasProtoRisk: boolean;
}

export function scanJsonDepthAndEscape(str: string, maxDepth: number): JsonScanResult {
  const len = str.length;
  const hasBackslash = str.includes('\\');
  const hasProtoRisk =
    (hasBackslash && str.includes('\\u00')) ||
    str.includes('__proto__') ||
    str.includes('constructor') ||
    str.includes('prototype');

  let depth = 0;
  let maxDepthSeen = 0;
  let depthExceeded = false;
  let i = 0;

  while (i < len) {
    const c = str.charCodeAt(i);
    if (c === 0x22) {
      let q = str.indexOf('"', i + 1);
      if (q === -1) break;
      if (hasBackslash) {
        let bs = str.indexOf('\\', i + 1);
        while (bs !== -1 && bs < q) {
          if (bs + 1 === q) {
            q = str.indexOf('"', q + 1);
            if (q === -1) return { depthExceeded, maxDepthSeen, hasProtoRisk };
          }
          bs = str.indexOf('\\', bs + 2);
        }
      }
      i = q + 1;
      continue;
    }
    if (c === 0x7b || c === 0x5b) {
      depth += 1;
      if (depth > maxDepthSeen) {
        maxDepthSeen = depth;
        if (depth > maxDepth) {
          depthExceeded = true;
        }
      }
    } else if ((c === 0x7d || c === 0x5d) && depth > 0) {
      depth -= 1;
    }
    i += 1;
  }

  return { depthExceeded, maxDepthSeen, hasProtoRisk };
}
