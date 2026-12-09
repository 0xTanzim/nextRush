import { execFileSync } from 'node:child_process';

import { DEFAULT_RUNTIME } from '../exec/runtimes.js';

export function checkRequestBodyFidelity(scenario, responseBodyText) {
  if (!scenario.body) return [];

  let declared;
  try {
    declared = JSON.parse(scenario.body);
  } catch {
    return [];
  }
  if (!Array.isArray(declared?.items)) return [];

  let response;
  try {
    response = JSON.parse(responseBodyText);
  } catch {
    return [];
  }
  if (typeof response?.itemCount !== 'number') return [];

  const expected = declared.items.length;
  if (response.itemCount !== expected) {
    return [
      `${scenario.id}: response itemCount ${response.itemCount} does not match the declared body's ` +
        `expected ${expected} — the server did not receive the full declared request body`,
    ];
  }
  return [];
}

export function checkFramingParity(headersById, { skip = false, strictLength = true } = {}) {
  if (skip) return [];

  const ids = Object.keys(headersById);
  const anyContentLength = ids.some((id) => headersById[id]['content-length'] !== undefined);
  if (!anyContentLength) return [];

  const expectedLength = strictLength
    ? ids.map((id) => headersById[id]['content-length']).find((length) => length !== undefined)
    : undefined;

  const problems = [];
  for (const id of ids) {
    const headers = headersById[id];
    const length = headers['content-length'];
    const transferEncoding = headers['transfer-encoding'];

    if (transferEncoding === 'chunked') {
      problems.push(
        `${id}: responds with Transfer-Encoding: chunked while other servers set Content-Length`
      );
      continue;
    }

    if (length === undefined) {
      problems.push(`${id}: missing Content-Length header while other servers set one`);
      continue;
    }

    if (strictLength && length !== expectedLength) {
      problems.push(
        `${id}: Content-Length ${length} (expected ${expectedLength}, matching other servers)`
      );
    }
  }

  return problems;
}

export function normalizeContentType(contentType) {
  if (!contentType) return '';
  const lower = String(contentType).toLowerCase().trim();
  if (lower === 'application/json; charset=utf-8' || lower === 'application/json;charset=utf-8') {
    return 'application/json';
  }
  return lower;
}

const ALWAYS_DYNAMIC_HEADERS = ['date', 'x-timestamp'];
const TRANSPORT_ONLY_HEADERS = new Set(['connection', 'keep-alive']);

export function checkHeaderSetParity(headersById, { ignore = [], strictLength = true, runtimeById = null } = {}) {
  const ids = Object.keys(headersById);
  if (ids.length < 2) {
    return [
      'response header set could not be compared (fewer than two servers) — header parity was NOT verified',
    ];
  }

  const ignored = new Set([...ALWAYS_DYNAMIC_HEADERS, ...ignore.map((name) => name.toLowerCase())]);
  if (!strictLength) ignored.add('content-length');

  const distinctRuntimes = runtimeById
    ? new Set(ids.map((id) => runtimeById[id] ?? DEFAULT_RUNTIME))
    : new Set(['single']);
  const isMixedRuntime = distinctRuntimes.size > 1;

  const checkGroup = (groupIds, headerFilter) => {
    const namesById = {};
    for (const id of groupIds) {
      namesById[id] = new Set(
        Object.keys(headersById[id] ?? {})
          .map((name) => name.toLowerCase())
          .filter((name) => !ignored.has(name) && headerFilter(name))
      );
    }
    const union = [...new Set(groupIds.flatMap((id) => [...namesById[id]]))].sort();
    const groupProblems = [];
    for (const name of union) {
      const withIt = groupIds.filter((id) => namesById[id].has(name));
      const without = groupIds.filter((id) => !namesById[id].has(name));
      if (without.length > 0) {
        if (withIt.length <= without.length) {
          groupProblems.push(`${withIt.join(', ')}: emits headers no other server emits: ${name}`);
        } else {
          groupProblems.push(`${without.join(', ')}: missing header every other server emits: ${name}`);
        }
        continue;
      }
      const values = new Set(
        groupIds.map((id) => {
          const val = headersById[id][name];
          return name === 'content-type' ? normalizeContentType(val) : val;
        })
      );
      if (values.size > 1) {
        const detail = groupIds.map((id) => `${id}="${String(headersById[id][name])}"`).join(', ');
        groupProblems.push(`servers disagree on header "${name}": ${detail}`);
      }
    }
    return groupProblems;
  };

  if (!isMixedRuntime) {
    return checkGroup(ids, () => true);
  }

  const problems = checkGroup(ids, (name) => !TRANSPORT_ONLY_HEADERS.has(name));
  for (const rt of distinctRuntimes) {
    const rtIds = ids.filter((id) => (runtimeById[id] ?? DEFAULT_RUNTIME) === rt);
    if (rtIds.length >= 2) {
      problems.push(...checkGroup(rtIds, (name) => TRANSPORT_ONLY_HEADERS.has(name)));
    }
  }
  return problems;
}

export function readListenBacklog(port) {
  try {
    // Send-Q on a LISTEN row is the accept-queue depth.
    const out = execFileSync('ss', ['-tln'], { encoding: 'utf8' });
    for (const line of out.split('\n')) {
      if (!line.includes('LISTEN')) continue;
      const cols = line.trim().split(/\s+/);
      const local = cols[3] ?? '';
      if (local.endsWith(`:${String(port)}`)) {
        const backlog = Number.parseInt(cols[2] ?? '', 10);
        return Number.isFinite(backlog) ? backlog : null;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function checkBacklogParity(backlogById, { runtimeById = null } = {}) {
  const entries = Object.entries(backlogById);
  const readable = entries.filter(([, v]) => typeof v === 'number');
  const unreadable = entries.filter(([, v]) => typeof v !== 'number').map(([id]) => id);

  const problems = [];
  if (readable.length < 2) {
    problems.push(
      `accept-queue backlog could not be read for ${unreadable.join(', ') || 'any server'} ` +
        '(is `ss` available?) — backlog parity was NOT verified'
    );
    return problems;
  }

  const distinctRuntimes = runtimeById
    ? new Set(readable.map(([id]) => runtimeById[id] ?? DEFAULT_RUNTIME))
    : new Set(['single']);

  if (distinctRuntimes.size <= 1) {
    const values = [...new Set(readable.map(([, v]) => v))];
    if (values.length > 1) {
      const detail = readable.map(([id, v]) => `${id}=${String(v)}`).join(', ');
      problems.push(
        `servers disagree on TCP accept-queue backlog (${detail}). A deeper queue ` +
          'advantages that server at high concurrency; set the same LISTEN_BACKLOG everywhere'
      );
    }
  } else {
    for (const rt of distinctRuntimes) {
      const group = readable.filter(([id]) => (runtimeById[id] ?? DEFAULT_RUNTIME) === rt);
      if (group.length < 2) continue;
      const values = [...new Set(group.map(([, v]) => v))];
      if (values.length > 1) {
        const detail = group.map(([id, v]) => `${id}=${String(v)}`).join(', ');
        problems.push(
          `${rt} servers disagree on TCP accept-queue backlog (${detail}). Set the same LISTEN_BACKLOG within ${rt}`
        );
      }
    }
  }
  if (unreadable.length > 0) {
    problems.push(`backlog unreadable for: ${unreadable.join(', ')} — not verified for those`);
  }
  return problems;
}

function getPath(object, path) {
  return path.split('.').reduce((value, key) => (value !== null && typeof value === 'object' ? value[key] : undefined), object);
}

function setPath(object, path, replacement) {
  const keys = path.split('.');
  const last = keys.pop();
  const parent = keys.reduce((value, key) => (value !== null && typeof value === 'object' ? value[key] : undefined), object);
  if (parent !== null && typeof parent === 'object' && Object.hasOwn(parent, last)) parent[last] = replacement;
}

export function normalizeVolatile(scenario, bodyText) {
  if (!scenario.volatileFields?.length) return bodyText;
  let parsed;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return bodyText;
  }
  for (const path of scenario.volatileFields) {
    if (getPath(parsed, path) !== undefined) setPath(parsed, path, '<volatile>');
  }
  return JSON.stringify(parsed);
}

function sameJson(bodyText, expected) {
  try {
    return JSON.stringify(JSON.parse(bodyText)) === JSON.stringify(expected);
  } catch {
    return false;
  }
}

export function checkDeclaredResponse(frameworkId, scenario, response) {
  const problems = [];
  const label = `${frameworkId} \u00b7 ${scenario.id}`;

  if (scenario.expectedBody !== undefined && !sameJson(response.body, scenario.expectedBody)) {
    problems.push(
      `${label}: body ${JSON.stringify(response.body)} is not the declared body ${JSON.stringify(scenario.expectedBody)}`
    );
  }

  for (const { name, value } of scenario.expectedHeaders ?? []) {
    const actual = response.headers[name];
    if (actual === undefined) {
      problems.push(`${label}: response header ${name} is missing`);
    } else if (value !== null && actual !== value) {
      problems.push(`${label}: response header ${name} is "${actual}", expected "${value}"`);
    }
  }

  if (scenario.nonEmptyBody === true && response.body.length === 0) {
    problems.push(`${label}: the response body is empty`);
  }

  return problems;
}

export const MULTIBYTE_NAME = '\u65e5\u672c\u8a9e \u{1F680} \u09ac\u09be\u0982\u09b2\u09be';
export const MULTIBYTE_BODY = JSON.stringify({ name: MULTIBYTE_NAME, email: 'multibyte@example.com' });

export function checkMultibyteFidelity(frameworkId, response) {
  const label = `${frameworkId} \u00b7 multibyte-body`;
  if (response.status !== 200) {
    return [`${label}: status ${response.status} (expected 200) for a chunked UTF-8 body`];
  }
  let name;
  try {
    name = JSON.parse(response.body)?.user?.name;
  } catch {
    return [`${label}: the response is not JSON: ${JSON.stringify(response.body)}`];
  }
  if (name !== MULTIBYTE_NAME) {
    return [
      `${label}: the echoed name ${JSON.stringify(name)} differs from the ${JSON.stringify(MULTIBYTE_NAME)} that was sent, ` +
        'so the server decodes a body that arrives in several chunks incorrectly',
    ];
  }
  return [];
}

export function responseHeaderBytes(headers) {
  let bytes = 0;
  for (const [name, value] of Object.entries(headers)) {
    for (const line of Array.isArray(value) ? value : [value]) {
      bytes += name.length + String(line).length + 4;
    }
  }
  return bytes;
}

export function checkWireSizeParity(headersById, { disclosed = new Set(), runtimeById = null } = {}) {
  const groups = new Map();
  for (const id of Object.keys(headersById)) {
    const runtime = runtimeById?.[id] ?? DEFAULT_RUNTIME;
    groups.set(runtime, [...(groups.get(runtime) ?? []), id]);
  }

  const problems = [];
  for (const ids of groups.values()) {
    const undisclosed = ids.filter((id) => !disclosed.has(id));
    const bytes = Object.fromEntries(undisclosed.map((id) => [id, responseHeaderBytes(headersById[id])]));
    const bySize = new Map();
    for (const id of undisclosed) bySize.set(bytes[id], [...(bySize.get(bytes[id]) ?? []), id]);
    if (bySize.size <= 1) continue;

    const ranked = [...bySize.entries()].sort((a, b) => b[1].length - a[1].length);
    if (ranked[0][1].length === ranked[1][1].length) {
      const detail = undisclosed.map((id) => `${id}=${bytes[id]}`).join(', ');
      problems.push(`undisclosed servers disagree on response header bytes (${detail})`);
      continue;
    }

    const [[expected, reference]] = ranked;
    for (const [size, members] of ranked.slice(1)) {
      const diff = Math.abs(size - expected);
      const direction = size < expected ? 'fewer' : 'more';
      for (const id of members) {
        problems.push(
          `${id} sends ${diff} ${direction} response header bytes than the undisclosed servers (${reference.join(', ')}); ` +
            'disclose it as a deviation with affectsWire: true, or make the servers send the same headers'
        );
      }
    }
  }
  return problems;
}
