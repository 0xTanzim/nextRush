import { spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { has, median, runtimeArgs } from '../harness.mjs';
import { resolveRatioWithOneShotRetry } from '../ratio-retry.mjs';
import { rawRequest } from '../raw-http.mjs';
import { summarizeWire } from '../wire-summary.mjs';
import { WIRE_POST_BODY, wrkArgs, wrkPostScript } from '../wrk.mjs';
import { parseWrkOutput } from '../../../../src/drivers/wrk.js';
import { mad, trimmedMean } from '../../../../src/core/stats.js';
import { MAX_CLIENT_CPU_BUSY_PCT, selectQuietestDisjointPins, startInterferenceWindow } from '../../../../src/measure/cpu-busy.js';
import { wrapWithTaskset } from '../../../../src/exec/pinning.js';
import { checkCpuGovernorAndTurbo, expandCpuList } from '../../../../src/exec/system.js';

export function interleaveArms(arms, rounds, run) {
  const collected = Object.fromEntries(arms.map(([k]) => [k, []]));
  for (let round = 0; round < rounds; round++) {
    const order = round % 2 === 1 ? [...arms].reverse() : arms;
    for (const [key, file, env] of order) {
      collected[key].push(run(file, env));
    }
  }
  return collected;
}

export function shuffleInPlace(items, randIntFn = (max) => randomInt(max)) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randIntFn(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export function stageBundle(ctx) {
  const deno = ctx.rt === 'deno';
  const entries = deno
    ? [
        ['hello-nextrush-root', 'bun'],
        ['hello-nextrush-deno', 'bun'],
        ['hello-hono', 'bun'],
      ]
    : [
        ['hello-nextrush-root', 'bun'],
        ['hello-nextrush-bun', 'bun'],
        ['hello-nextrush-node', 'node'],
        ['hello-hono', 'bun'],
        ['hello-hono-node', 'node'],
        ['hello-fastify', 'node'],
      ];
  if (ctx.rt === 'bun') entries.push(['hello-elysia', 'bun']);
  for (const [name, target] of entries) {
    const { kb } = ctx.build(name, target);
    if (deno) ctx.row('INFO', `bundle.${name}.kb`, `${String(kb)} KB (INFO on deno)`);
    else if (name === 'hello-elysia') ctx.row('INFO', `bundle.${name}.kb`, `${String(kb)} KB (Bun-only)`);
    else ctx.gate(`bundle.${name}.kb`, kb, ctx.budgets.bundleKb?.[name], ' KB');
  }
  if (deno) ctx.row('WARN', 'bundle.hello-fastify.kb', 'skipped', 'Fastify has no Deno target');
}

function runN(ctx, file, env, n) {
  const T = [];
  const R = [];
  for (let i = 0; i < n; i++) {
    const r = spawnSync(ctx.rt, runtimeArgs(ctx.rt, file), {
      env: { ...process.env, ...env },
      encoding: 'utf8',
      timeout: 30_000,
    });
    const m = /T=([\d.]+) RSS=([\d.]+)/.exec(r.stdout);
    if (m) { T.push(Number(m[1])); R.push(Number(m[2])); }
  }
  return { t: median(T), rss: median(R) };
}

export function stageCold(ctx) {
  const nr = ctx.build(ctx.rt === 'deno' ? 'coldstart-nextrush-deno' : 'coldstart-nextrush-bun', ctx.target).out;
  const hono = ctx.build('coldstart-hono', ctx.target).out;
  const elysia = ctx.rt === 'bun' ? ctx.build('coldstart-elysia', 'bun').out : null;
  for (const n of [25, 1000]) {
    let a = runN(ctx, nr, { N: n }, 7);
    let b = runN(ctx, hono, { N: n }, 7);
    ctx.row('INFO', `cold.n${n}.nextrush`, `${a.t.toFixed(1)} ms, ${a.rss.toFixed(1)} MB RSS`);
    ctx.row('INFO', `cold.n${n}.hono`, `${b.t.toFixed(1)} ms, ${b.rss.toFixed(1)} MB RSS`);
    let ratio = Number((a.t / b.t).toFixed(2));
    const rule = ctx.budgets.ratios?.[`cold.n${n}.vs_hono`];
    if (ctx.rt !== 'deno') {
      ratio = resolveRatioWithOneShotRetry({
        name: `cold.n${n}.vs_hono`,
        firstRatio: ratio,
        max: rule?.max,
        remeasure: () => {
          const a2 = runN(ctx, nr, { N: n }, 7);
          const b2 = runN(ctx, hono, { N: n }, 7);
          ctx.row('INFO', `cold.n${n}.nextrush.retry`, `${a2.t.toFixed(1)} ms, ${a2.rss.toFixed(1)} MB RSS (retry)`);
          ctx.row('INFO', `cold.n${n}.hono.retry`, `${b2.t.toFixed(1)} ms, ${b2.rss.toFixed(1)} MB RSS (retry)`);
          a = a2;
          b = b2;
          return Number((a2.t / b2.t).toFixed(2));
        },
        row: ctx.row,
      });
      ctx.gate(`cold.n${n}.vs_hono`, ratio, rule);
    } else {
      ctx.row('INFO', `cold.n${n}.vs_hono`, `${String(ratio)} (not gated on deno)`);
    }
    if (elysia) {
      const e = runN(ctx, elysia, { N: n }, 7);
      ctx.row('INFO', `cold.n${n}.elysia`, `${e.t.toFixed(1)} ms, ${e.rss.toFixed(1)} MB RSS (Bun-only)`);
    }
  }
}

function inprocUs(ctx, file, env) {
  const r = spawnSync(ctx.rt, runtimeArgs(ctx.rt, file), {
    env: { ...process.env, N: '100000', HEADERS: '4', ...env },
    encoding: 'utf8',
    timeout: 60_000,
  });
  const m = /US=([\d.]+)/.exec(r.stdout);
  if (!m) throw new Error(`inproc failed: ${r.stderr}`);
  const adapter = /ADAPTER=(\S+) RUNTIME=(\S+)/.exec(r.stdout);
  const count = /COUNT=(\d+)/.exec(r.stdout);
  return {
    us: Number(m[1]),
    adapter: adapter ? `${adapter[1]} on ${adapter[2]}` : 'unreported',
    count: count ? Number(count[1]) : null,
  };
}

export function stageInproc(ctx) {
  const files = {
    raw: ctx.build('inproc-raw', ctx.target).out,
    hono: ctx.build('inproc-hono', ctx.target).out,
    nr: ctx.build('inproc-nextrush', ctx.target).out,
    cls: ctx.build('inproc-nextrush-class', ctx.target).out,
    web: ctx.build('inproc-nextrush-web', ctx.target).out,
    post: ctx.build('inproc-nextrush-post', ctx.target).out,
    postHono: ctx.build('inproc-hono-post', ctx.target).out,
  };
  const summarize = (runs) => {
    const values = runs.map((run) => run.us);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const spreadPct = min > 0 ? Math.round(((max - min) / min) * 1000) / 10 : 0;
    return {
      us: min,
      medianUs: median(values),
      madUs: mad(values),
      trimmedMeanUs: trimmedMean(values),
      spreadPct,
      adapter: runs[0].adapter,
      count: runs[0].count,
    };
  };
  const arms = [
    ['raw', files.raw, {}],
    ['hono', files.hono, {}],
    ['nr', files.nr, {}],
    ['nrNt', files.nr, { TIMEOUT: '0' }],
    ['cls', files.cls, {}],
    ['web', files.web, {}],
  ];
  const collected = interleaveArms(arms, 3, (file, env) => inprocUs(ctx, file, env));
  const raw = summarize(collected.raw).us;
  const hono = summarize(collected.hono).us;
  const mine = summarize(collected.nr);
  const nr = mine.us;
  const nrNt = summarize(collected.nrNt).us;
  const cls = summarize(collected.cls).us;
  const web = summarize(collected.web);
  ctx.row('INFO', 'inproc.raw.us', `${raw.toFixed(2)} us/req (floor)`);
  ctx.row('INFO', 'inproc.hono.us', `${hono.toFixed(2)} us/req`);
  ctx.row('INFO', 'inproc.nextrush.us', `${ctx.record('inproc.nextrush.us', nr)} us/req (${mine.adapter}, med=${mine.medianUs.toFixed(2)}, mad=${(mine.madUs ?? 0).toFixed(2)}, spread=${mine.spreadPct}%)`);
  ctx.row('INFO', 'inproc.class.us', `${cls.toFixed(2)} us/req (${(cls / nr).toFixed(2)}x vs functional)`);
  ctx.row('INFO', 'inproc.nextrush.web.us', `${web.us.toFixed(2)} us/req (${web.adapter} — control, same runtime)`);
  ctx.row('INFO', 'inproc.nextrush.no-timeout.us', `${nrNt.toFixed(2)} us/req (timeout race cost = ${(nr - nrNt).toFixed(2)} us)`);
  let ratio = Number((nr / hono).toFixed(2));
  if (ctx.rt === 'bun') {
    const getRule = ctx.budgets.ratios?.['inproc.nextrush.vs_hono'];
    ratio = resolveRatioWithOneShotRetry({
      name: 'inproc.nextrush.vs_hono',
      firstRatio: ratio,
      max: getRule?.max,
      remeasure: () => {
        const retryGet = interleaveArms([['nr', files.nr, {}], ['hono', files.hono, {}]], 3, (file, env) => inprocUs(ctx, file, env));
        const nr2 = summarize(retryGet.nr).us;
        const hono2 = summarize(retryGet.hono).us;
        ctx.row('INFO', 'inproc.nextrush.us.retry', `${nr2.toFixed(2)} us/req`);
        ctx.row('INFO', 'inproc.hono.us.retry', `${hono2.toFixed(2)} us/req`);
        return Number((nr2 / hono2).toFixed(2));
      },
      row: ctx.row,
    });
    ctx.gate('inproc.nextrush.vs_hono', ratio, getRule);
  } else {
    ctx.row('INFO', 'inproc.nextrush.vs_hono', `${ratio} (not gated: arms use different request models — see inproc.*.web.us)`);
  }

  const measurePost = () => {
    const postCollected = interleaveArms([['post', files.post, {}], ['postHono', files.postHono, {}]], 3, (file, env) => inprocUs(ctx, file, env));
    return { post: summarize(postCollected.post), postHono: summarize(postCollected.postHono) };
  };
  let { post, postHono } = measurePost();
  if (post.count !== postHono.count) {
    throw new Error(`POST arms measured different request counts: ${post.count} vs ${postHono.count}`);
  }
  ctx.row('INFO', 'inproc.post.nextrush.us', `${post.us.toFixed(2)} us/req (${String(post.count)} req, med=${post.medianUs.toFixed(2)}, mad=${(post.madUs ?? 0).toFixed(2)}, spread=${post.spreadPct}%)`);
  ctx.row('INFO', 'inproc.post.hono.us', `${postHono.us.toFixed(2)} us/req (${String(postHono.count)} req, med=${postHono.medianUs.toFixed(2)}, mad=${(postHono.madUs ?? 0).toFixed(2)}, spread=${postHono.spreadPct}%)`);
  const postRule = ctx.budgets.ratios?.['inproc.post.nextrush.vs_hono'];
  let postRatio = Number((post.us / postHono.us).toFixed(2));
  if (ctx.rt === 'bun') {
    postRatio = resolveRatioWithOneShotRetry({
      name: 'inproc.post.nextrush.vs_hono',
      firstRatio: postRatio,
      max: postRule?.max,
      remeasure: () => {
        ({ post, postHono } = measurePost());
        if (post.count !== postHono.count) {
          throw new Error(`POST retry arms measured different request counts: ${post.count} vs ${postHono.count}`);
        }
        ctx.row('INFO', 'inproc.post.nextrush.us.retry', `${post.us.toFixed(2)} us/req (${String(post.count)} req)`);
        ctx.row('INFO', 'inproc.post.hono.us.retry', `${postHono.us.toFixed(2)} us/req (${String(postHono.count)} req)`);
        return Number((post.us / postHono.us).toFixed(2));
      },
      row: ctx.row,
    });
    ctx.gate('inproc.post.nextrush.vs_hono', postRatio, postRule);
  } else {
    ctx.row('INFO', 'inproc.post.nextrush.vs_hono', `${postRatio} (not gated on ${ctx.rt})`);
  }

  const h12Collected = interleaveArms(
    [['nr12', files.nr, { HEADERS: '12' }], ['hono12', files.hono, { HEADERS: '12' }]],
    3,
    (file, env) => inprocUs(ctx, file, env)
  );
  const nr12 = summarize(h12Collected.nr12);
  const hono12 = summarize(h12Collected.hono12);
  ctx.row('INFO', 'inproc.nextrush.h12.us', `${nr12.us.toFixed(2)} us/req (med=${nr12.medianUs.toFixed(2)}, mad=${(nr12.madUs ?? 0).toFixed(2)}, spread=${nr12.spreadPct}%)`);
  ctx.row('INFO', 'inproc.hono.h12.us', `${hono12.us.toFixed(2)} us/req (med=${hono12.medianUs.toFixed(2)}, mad=${(hono12.madUs ?? 0).toFixed(2)}, spread=${hono12.spreadPct}%)`);
  const ratio12 = Number((nr12.us / hono12.us).toFixed(2));
  if (ctx.rt === 'bun') {
    ctx.gate('inproc.nextrush.vs_hono.h12', ratio12, ctx.budgets.ratios?.['inproc.nextrush.vs_hono.h12']);
  } else {
    ctx.row('INFO', 'inproc.nextrush.vs_hono.h12', `${ratio12} (not gated on ${ctx.rt})`);
  }
}

function wrkRun(port, options = {}, pins = {}) {
  const clientPin = pins.clientPin ?? null;
  const clientCpus = pins.clientCpus ?? [];
  const { command, args } = wrapWithTaskset('wrk', wrkArgs({ url: `http://127.0.0.1:${port}/`, latency: true, ...options }), clientPin, { label: 'Client' });
  const win = clientCpus.length > 0
    ? startInterferenceWindow({
        clientCpus,
        clientSiblingCpus: pins.clientSiblingCpus ?? [],
        serverCpus: pins.serverCpus ?? [],
        serverSiblingCpus: pins.serverSiblingCpus ?? [],
        osCpus: pins.osCpus ?? [],
      })
    : null;
  const r = spawnSync(command, args, { encoding: 'utf8', timeout: 60_000 });
  const intf = win?.stop() ?? null;
  if (r.error || r.status !== 0) {
    throw new Error(`wrk failed (${r.error?.message || `exit ${r.status}`}): ${r.stderr || ''}`);
  }
  const parsed = parseWrkOutput(r.stdout);
  return {
    rps: parsed.rps,
    p50: parsed.latency.p50 ?? null,
    p99: parsed.latency.p99 ?? null,
    clientCpuPct: intf?.clientCpuPct ?? null,
    clientSiblingNoisePct: intf?.clientSiblingNoisePct ?? null,
    serverCpuPct: intf?.serverCpuPct ?? null,
  };
}

function threeRuns(port, options, pins) {
  const samples = [wrkRun(port, options, pins), wrkRun(port, options, pins), wrkRun(port, options, pins)];
  const cpuSamples = samples.map((s) => s.clientCpuPct).filter((v) => typeof v === 'number');
  const sibSamples = samples.map((s) => s.clientSiblingNoisePct).filter((v) => typeof v === 'number');
  const srvSamples = samples.map((s) => s.serverCpuPct).filter((v) => typeof v === 'number');
  const midIdx = Math.floor(samples.length / 2);
  const byRps = [...samples].sort((a, b) => a.rps - b.rps);
  return {
    rps: samples.map((s) => s.rps),
    p50: byRps[midIdx].p50,
    p99: byRps[midIdx].p99,
    maxClientCpuPct: cpuSamples.length > 0 ? Math.max(...cpuSamples) : null,
    maxSiblingNoisePct: sibSamples.length > 0 ? Math.max(...sibSamples) : null,
    maxServerCpuPct: srvSamples.length > 0 ? Math.max(...srvSamples) : null,
  };
}

async function assertPostAnswers(port, entry) {
  const probe = await rawRequest(port, {
    method: 'POST',
    target: '/',
    headers: { 'content-type': 'application/json' },
    body: WIRE_POST_BODY,
  });
  if (probe.status !== 200) throw new Error(`wire POST ${entry} answered ${probe.status}`);
  let parsed;
  try {
    parsed = JSON.parse(probe.body);
  } catch {
    throw new Error(`wire POST ${entry} answered non-JSON: ${probe.body.slice(0, 80)}`);
  }
  if (parsed?.ok !== true) throw new Error(`wire POST ${entry} answered ${probe.body.slice(0, 80)}`);
}

export async function stageWire(ctx) {
  if (!has('wrk')) return ctx.row('WARN', 'wire', 'skipped', 'wrk not installed');
  const pins = await selectQuietestDisjointPins({ sampleMs: 500 });
  const gov = checkCpuGovernorAndTurbo();
  const clientCpus = pins.clientPin ? expandCpuList(pins.clientPin) : [];
  const pinCtx = {
    clientPin: pins.clientPin,
    clientCpus,
    clientSiblingCpus: pins.clientSiblingCpus ?? [],
    serverCpus: pins.serverCpus ?? (pins.serverPin ? expandCpuList(pins.serverPin) : []),
    serverSiblingCpus: pins.serverSiblingCpus ?? [],
    osCpus: pins.osCpus ?? [],
  };
  if (pins.serverPin && pins.clientPin) {
    ctx.row('INFO', 'wire.pinning', `server=${pins.serverPin} client=${pins.clientPin} os=${pins.reservedPin ?? '-'} (${pins.physicalCores} physical cores)`);
  }
  ctx.row('INFO', 'wire.scope', 'directional 3s dev-check only; use bench:xray --tma / bench:loop --metric p99 (>=30s) for verdicts');
  for (const w of gov.warnings) ctx.row('WARN', 'wire.governor', 'powersave/turbo', w);
  const postScript = join(ctx.out, 'wrk-post.lua');
  writeFileSync(postScript, wrkPostScript());
  const res = {};
  let port = 4300;
  const run = async (entry, env = {}, options = {}) => {
    const { out } = ctx.build(entry, ctx.target);
    port += 1;
    return ctx.withServer(out, port, env, () => {
      wrkRun(port, { duration: '1s', connections: 64, ...options }, pinCtx);
      return threeRuns(port, options, pinCtx);
    }, { serverPin: pins.serverPin });
  };
  const runPost = async (entry) => {
    const { out } = ctx.build(entry, ctx.target);
    port += 1;
    return ctx.withServer(out, port, {}, async () => {
      await assertPostAnswers(port, entry);
      wrkRun(port, { duration: '1s', connections: 64, script: postScript }, pinCtx);
      return threeRuns(port, { script: postScript }, pinCtx);
    }, { serverPin: pins.serverPin });
  };
  const cases = [
    ['raw', 'serve-raw', {}],
    ['hono', 'serve-hono', {}],
    ['nr', 'serve-nextrush', {}],
    ['nr0', 'serve-nextrush', { TIMEOUT: '0' }],
  ];
  if (ctx.rt === 'bun') cases.push(['elysia', 'serve-elysia', {}]);
  shuffleInPlace(cases);
  ctx.row('INFO', 'wire.order', cases.map(([k]) => k).join(' -> '));
  for (const [key, entry, env] of cases) {
    res[key] = await run(entry, env);
  }
  const raw = summarizeWire(res.raw.rps);
  const hono = summarizeWire(res.hono.rps);
  const nr = summarizeWire(res.nr.rps);
  const nr0 = summarizeWire(res.nr0.rps);
  const clientPeaks = [res.raw, res.hono, res.nr, res.nr0].map((r) => r.maxClientCpuPct).filter((v) => typeof v === 'number');
  const siblingPeaks = [res.raw, res.hono, res.nr, res.nr0].map((r) => r.maxSiblingNoisePct).filter((v) => typeof v === 'number');
  const serverPeaks = [res.raw, res.hono, res.nr, res.nr0].map((r) => r.maxServerCpuPct).filter((v) => typeof v === 'number');
  ctx.row('INFO', 'wire.raw.rps', `${raw.display} p50=${res.raw.p50 ?? '-'} p99=${res.raw.p99 ?? '-'} (floor, client=${res.raw.maxClientCpuPct ?? '?'}%)`);
  ctx.row('INFO', 'wire.hono.rps', `${hono.display} p50=${res.hono.p50 ?? '-'} p99=${res.hono.p99 ?? '-'}`);
  const nrText = ctx.record('wire.nextrush.rps', Math.round(nr.median));
  ctx.row('INFO', 'wire.nextrush.rps', `${nrText} rps (${String(Math.round(nr.min))}–${String(Math.round(nr.max))}) p50=${res.nr.p50 ?? '-'} p99=${res.nr.p99 ?? '-'}`);
  ctx.row('INFO', 'wire.nextrush.no-timeout.rps', nr0.display);
  if (res.elysia) {
    const elysia = summarizeWire(res.elysia.rps);
    ctx.row('INFO', 'wire.elysia.rps', `${elysia.display} p50=${res.elysia.p50 ?? '-'} p99=${res.elysia.p99 ?? '-'} (Bun-only)`);
  }

  const postCases = shuffleInPlace([
    ['postHono', 'serve-hono-post'],
    ['postNr', 'serve-nextrush-post'],
  ]);
  const postRes = {};
  for (const [key, entry] of postCases) postRes[key] = await runPost(entry);
  const postHonoRun = postRes.postHono;
  const postNrRun = postRes.postNr;
  const postHono = summarizeWire(postHonoRun.rps);
  const postNr = summarizeWire(postNrRun.rps);
  if (typeof postHonoRun.maxClientCpuPct === 'number') clientPeaks.push(postHonoRun.maxClientCpuPct);
  if (typeof postNrRun.maxClientCpuPct === 'number') clientPeaks.push(postNrRun.maxClientCpuPct);
  if (typeof postHonoRun.maxSiblingNoisePct === 'number') siblingPeaks.push(postHonoRun.maxSiblingNoisePct);
  if (typeof postNrRun.maxSiblingNoisePct === 'number') siblingPeaks.push(postNrRun.maxSiblingNoisePct);
  if (typeof postHonoRun.maxServerCpuPct === 'number') serverPeaks.push(postHonoRun.maxServerCpuPct);
  if (typeof postNrRun.maxServerCpuPct === 'number') serverPeaks.push(postNrRun.maxServerCpuPct);
  ctx.row('INFO', 'wire.post.hono.rps', `${postHono.display} p50=${postHonoRun.p50 ?? '-'} p99=${postHonoRun.p99 ?? '-'}`);
  const postNrText = ctx.record('wire.post.nextrush.rps', Math.round(postNr.median));
  ctx.row('INFO', 'wire.post.nextrush.rps', `${postNrText} rps (${String(Math.round(postNr.min))}–${String(Math.round(postNr.max))}) p50=${postNrRun.p50 ?? '-'} p99=${postNrRun.p99 ?? '-'}`);
  const postRatio = postHono.median > 0 ? Number((postNr.median / postHono.median).toFixed(2)) : 0;
  ctx.row('INFO', 'wire.post.nextrush.vs_hono', ctx.record('wire.post.nextrush.vs_hono', postRatio));
  if (clientPeaks.length > 0) {
    const peakClient = Math.max(...clientPeaks);
    const recordedPeak = ctx.record('wire.client_cpu_pct', peakClient);
    const saturated = peakClient >= MAX_CLIENT_CPU_BUSY_PCT;
    ctx.row(saturated ? 'WARN' : 'INFO', 'wire.client_cpu_pct', `${recordedPeak}% (limit <${MAX_CLIENT_CPU_BUSY_PCT}%)${saturated ? ' [SATURATED — directional invalid]' : ''}`);
  }
  if (serverPeaks.length > 0) {
    ctx.row('INFO', 'wire.server_cpu_pct', `${Math.max(...serverPeaks)}% (peak on server core ${pins.serverPin ?? '-'})`);
  }
  if (siblingPeaks.length > 0) {
    const peakSib = Math.max(...siblingPeaks);
    const noisy = peakSib >= 15;
    ctx.row(noisy ? 'WARN' : 'INFO', 'wire.client_sibling_noise_pct', `${peakSib}% (limit <15%)${noisy ? ' [HOST_NOISY — background app interference]' : ''}`);
  }
  if (ctx.rt === 'bun') {
    const postElysiaRun = await runPost('serve-elysia-post');
    const postElysia = summarizeWire(postElysiaRun.rps);
    ctx.row('INFO', 'wire.post.elysia.rps', `${postElysia.display} p50=${postElysiaRun.p50 ?? '-'} p99=${postElysiaRun.p99 ?? '-'} (Bun-only)`);
  }
}
