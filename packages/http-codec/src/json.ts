export interface JsonScanResult {
  readonly depthExceeded: boolean;
  readonly maxDepthSeen: number;
  readonly hasProtoRisk: boolean;
}

function matchesProtoTokenAt(str: string, i: number, code: number): boolean {
  if (code === 0x5f) {
    return str.charCodeAt(i + 1) === 0x5f && str.startsWith('__proto__', i);
  }
  if (code === 0x63) {
    return str.charCodeAt(i + 1) === 0x6f && str.startsWith('constructor', i);
  }
  if (code === 0x70) {
    return str.charCodeAt(i + 1) === 0x72 && str.startsWith('prototype', i);
  }
  return false;
}

export function scanJsonDepthAndEscape(str: string, maxDepth: number): JsonScanResult {
  const len = str.length;
  let depth = 0;
  let maxDepthSeen = 0;
  let depthExceeded = false;
  let hasProtoRisk = false;
  let inString = false;

  for (let i = 0; i < len; i++) {
    const c = str.charCodeAt(i);
    if (!hasProtoRisk && (c === 0x5f || c === 0x63 || c === 0x70) && matchesProtoTokenAt(str, i, c)) {
      hasProtoRisk = true;
    }
    if (inString) {
      if (c === 0x5c) {
        if (
          !hasProtoRisk &&
          i + 3 < len &&
          str.charCodeAt(i + 1) === 0x75 &&
          str.charCodeAt(i + 2) === 0x30 &&
          str.charCodeAt(i + 3) === 0x30
        ) {
          hasProtoRisk = true;
        }
        i += 1;
        continue;
      }
      if (c === 0x22) {
        inString = false;
      }
      continue;
    }
    if (c === 0x22) {
      inString = true;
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
  }

  return { depthExceeded, maxDepthSeen, hasProtoRisk };
}
