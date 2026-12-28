const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HEX4_RE = /^[\da-fA-F]{1,4}$/;

export function parseIpv4Int(value: string): number | undefined {
  const m = IPV4_RE.exec(value);
  if (!m) return undefined;
  for (let i = 1; i <= 4; i++) {
    const part = m[i]!;
    if (part.length > 1 && part.charCodeAt(0) === 48) return undefined;
  }
  const a = Number(m[1]),
    b = Number(m[2]),
    c = Number(m[3]),
    d = Number(m[4]);
  return (a | b | c | d) > 255 ? undefined : ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

export function isValidIpv4(ip: string): boolean {
  return parseIpv4Int(ip) !== undefined;
}

export function parseIpv6Groups(ip: string): number[] | undefined {
  let clean = ip.startsWith('[') && ip.endsWith(']') ? ip.slice(1, -1) : ip;
  const zoneIdx = clean.indexOf('%');
  if (zoneIdx !== -1) clean = clean.slice(0, zoneIdx);
  const halves = clean.split('::');
  if (halves.length > 2) return undefined;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 ? (halves[1] ? halves[1].split(':') : []) : undefined;
  const parts = tail ? head.concat(tail) : clean.split(':');
  const last = parts[parts.length - 1];
  const hasDot = last?.includes('.') ?? false;
  const v4 = hasDot ? parseIpv4Int(last!) : undefined;
  if (hasDot && v4 === undefined) return undefined;
  if (tail && v4 !== undefined && head.length > 0 && tail.length === 0) return undefined;
  const slots = parts.length + (v4 !== undefined ? 1 : 0);
  if (tail ? slots > 7 : slots !== 8) return undefined;
  const out: number[] = [];
  const pushPart = (p: string, isLast: boolean): boolean => {
    if (isLast && v4 !== undefined) {
      out.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      return true;
    }
    if (!HEX4_RE.test(p)) return false;
    out.push(Number.parseInt(p, 16));
    return true;
  };
  for (let i = 0; i < head.length; i++) {
    if (!pushPart(head[i]!, !tail && i === head.length - 1)) return undefined;
  }
  if (tail) {
    for (let k = 8 - slots; k > 0; k--) out.push(0);
    for (let i = 0; i < tail.length; i++) {
      if (!pushPart(tail[i]!, i === tail.length - 1)) return undefined;
    }
  }
  return out.length === 8 ? out : undefined;
}

export function isValidIpv6(ip: string): boolean {
  return parseIpv6Groups(ip) !== undefined;
}

function extractMappedIpv4Int(groups: readonly number[]): number | undefined {
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    return ((groups[6]! << 16) | groups[7]!) >>> 0;
  }
  return undefined;
}

export function isIpInCidr(ip: string, cidr: string): boolean {
  const slash = cidr.indexOf('/');
  if (slash === -1) return ip === cidr;
  const netStr = cidr.slice(0, slash);
  const prefixStr = cidr.slice(slash + 1);
  if (!/^\d{1,3}$/.test(prefixStr)) return false;
  if (prefixStr.length > 1 && prefixStr.charCodeAt(0) === 48) return false;
  const prefix = Number(prefixStr);
  if (!Number.isInteger(prefix) || prefix < 0) return false;
  const net4 = parseIpv4Int(netStr);
  if (net4 !== undefined && prefix <= 32) {
    let ip4 = parseIpv4Int(ip);
    if (ip4 === undefined) {
      const ip6 = parseIpv6Groups(ip);
      if (ip6 !== undefined) ip4 = extractMappedIpv4Int(ip6);
    }
    if (ip4 === undefined) return false;
    const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
    return ((ip4 & mask) >>> 0) === ((net4 & mask) >>> 0);
  }
  const ip6 = parseIpv6Groups(ip);
  const net6 = parseIpv6Groups(netStr);
  if (ip6 !== undefined && net6 !== undefined && prefix <= 128) {
    let rem = prefix;
    for (let i = 0; i < 8 && rem > 0; i++) {
      const bits = rem >= 16 ? 16 : rem;
      const mask = (0xffff << (16 - bits)) & 0xffff;
      if ((ip6[i]! & mask) !== (net6[i]! & mask)) return false;
      rem -= bits;
    }
    return true;
  }
  return false;
}

function isLoopbackIpv4(ip: number): boolean {
  return (ip >>> 24) === 127;
}

function isBlockedPrivateIpv4(ip: number): boolean {
  const first = ip >>> 24;
  const second = (ip >>> 16) & 0xff;
  if (first === 0 || first === 10) return true;
  if (first === 100 && second >= 64 && second <= 127) return true;
  if (first === 169 && second === 254) return true;
  if (first === 172 && second >= 16 && second <= 31) return true;
  if (first === 192 && second === 168) return true;
  return false;
}

export function isPrivateOrMetadataHost(
  rawHost: string | undefined,
  options?: { readonly allowLoopback?: boolean }
): boolean {
  if (!rawHost) return false;
  const allowLoopback = options?.allowLoopback === true;
  const normalized = rawHost.toLowerCase();
  const unbracketed =
    normalized.startsWith('[') && normalized.endsWith(']')
      ? normalized.slice(1, -1)
      : normalized;
  let bareEnd = unbracketed.length;
  while (bareEnd > 0 && unbracketed.charCodeAt(bareEnd - 1) === 46) bareEnd--;
  const bare = bareEnd === unbracketed.length ? unbracketed : unbracketed.slice(0, bareEnd);

  if (bare === 'localhost' || bare.endsWith('.localhost') || bare === '::1') {
    return !allowLoopback;
  }

  const ipv4 = parseIpv4Int(bare);
  if (ipv4 !== undefined) {
    if (isLoopbackIpv4(ipv4)) return !allowLoopback;
    return isBlockedPrivateIpv4(ipv4);
  }

  if (bare === 'metadata.google.internal' || bare === 'metadata.goog') {
    return true;
  }

  if (bare.includes(':')) {
    const groups = parseIpv6Groups(bare);
    if (!groups) return true;
    const first = groups[0]!;
    if (groups.every((group) => group === 0)) return true;
    if (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) return !allowLoopback;
    if (
      (first & 0xfe00) === 0xfc00 ||
      (first & 0xffc0) === 0xfe80 ||
      (first & 0xffc0) === 0xfec0 ||
      (first === 0x64 && groups[1] === 0xff9b && groups[2] === 1)
    ) {
      return true;
    }
    let embedded: number | undefined;
    const isZeroPrefix = groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0;
    if (
      isZeroPrefix &&
      ((groups[4] === 0 && (groups[5] === 0xffff || groups[5] === 0)) || (groups[4] === 0xffff && groups[5] === 0))
    ) {
      embedded = ((groups[6]! << 16) | groups[7]!) >>> 0;
    } else if (
      first === 0x64 &&
      groups[1] === 0xff9b &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      groups[5] === 0
    ) {
      embedded = ((groups[6]! << 16) | groups[7]!) >>> 0;
    } else if (first === 0x2002) {
      embedded = ((groups[1]! << 16) | groups[2]!) >>> 0;
    } else if (first === 0x2001 && groups[1] === 0) {
      embedded = (~((groups[6]! << 16) | groups[7]!)) >>> 0;
    }
    if (embedded !== undefined) return isLoopbackIpv4(embedded) ? !allowLoopback : isBlockedPrivateIpv4(embedded);
  }

  return false;
}

export function isValidCidrOrIp(entry: unknown): entry is string {
  if (typeof entry !== 'string') return false;
  const trimmed = entry.trim();
  if (trimmed.length === 0 || trimmed.includes('%')) return false;
  const slash = trimmed.indexOf('/');
  if (slash === -1) {
    return parseIpv4Int(trimmed) !== undefined || parseIpv6Groups(trimmed) !== undefined;
  }
  const ipPart = trimmed.slice(0, slash);
  const prefixPart = trimmed.slice(slash + 1);
  if (prefixPart.length === 0 || !/^\d{1,3}$/.test(prefixPart)) return false;
  if (prefixPart.length > 1 && prefixPart.charCodeAt(0) === 48) return false;
  const prefix = Number(prefixPart);
  if (parseIpv4Int(ipPart) !== undefined) return prefix >= 0 && prefix <= 32;
  if (parseIpv6Groups(ipPart) !== undefined) return prefix >= 0 && prefix <= 128;
  return false;
}

export function isValidClientIp(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed || trimmed.includes('%')) return undefined;
  return parseIpv4Int(trimmed) !== undefined || parseIpv6Groups(trimmed) !== undefined
    ? trimmed
    : undefined;
}

function formatIpv6Canonical(groups: readonly number[]): string {
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < 8; i++) {
    if (groups[i] === 0) {
      if (curStart === -1) curStart = i;
      curLen++;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }
  if (bestLen < 2) {
    let out = (groups[0] ?? 0).toString(16);
    for (let i = 1; i < 8; i++) out += `:${(groups[i] ?? 0).toString(16)}`;
    return out;
  }
  const head = groups.slice(0, bestStart).map((g) => g.toString(16)).join(':');
  const tail = groups.slice(bestStart + bestLen).map((g) => g.toString(16)).join(':');
  return `${head}::${tail}`;
}

export function normalizeCanonicalIp(ip: string): string {
  let normalized = ip.trim();
  if (normalized.length === 0 || normalized.includes('%')) return '';
  if (normalized.startsWith('[') && normalized.endsWith(']')) {
    normalized = normalized.slice(1, -1);
  }
  const portMatch = /^\[?([^\]]+)\]:(\d+)$/.exec(normalized);
  if (portMatch?.[1] && isValidIpv4(portMatch[1])) {
    normalized = portMatch[1];
  } else {
    const barePort = /^(.+):(\d+)$/.exec(normalized);
    if (barePort?.[1] && isValidIpv4(barePort[1])) normalized = barePort[1];
  }
  if (normalized.includes(':')) {
    const groups = parseIpv6Groups(normalized);
    if (groups === undefined) return '';
    const mapped = extractMappedIpv4Int(groups);
    if (mapped !== undefined) {
      return `${String((mapped >>> 24) & 0xff)}.${String((mapped >>> 16) & 0xff)}.${String((mapped >>> 8) & 0xff)}.${String(mapped & 0xff)}`;
    }
    return formatIpv6Canonical(groups);
  }
  return isValidIpv4(normalized) ? normalized : '';
}
