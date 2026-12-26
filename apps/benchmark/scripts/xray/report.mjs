export function renderXrayMarkdown(out, { rt, scenarioId, warmup, duration, diagWarmup, diagDuration, connections, mode, pins }) {
  const coreSnapText = (out.pinning.coreBusySnapshot ?? []).map((c) => `${c.cpus}:${c.busyPct}%`).join(', ');
  const serverCpuNote = [
    typeof out.passes.wire?.interference?.wrk?.serverCpuPct === 'number' ? `wrk=${out.passes.wire.interference.wrk.serverCpuPct}%` : null,
    typeof out.passes.wire?.interference?.oha?.serverCpuPct === 'number' ? `oha=${out.passes.wire.interference.oha.serverCpuPct}%` : null,
    typeof out.passes.pmu?.serverCpuPct === 'number' ? `pmu=${out.passes.pmu.serverCpuPct}%` : null,
  ].filter(Boolean).join(', ');

  return [
    `# 5-Layer X-Ray Report (${rt} / ${scenarioId})`,
    '',
    `- **Verdict Eligibility:** \`${out.verdictClass}\` (warmup \`${warmup}\`, steady \`${duration}\`, diag \`${diagWarmup}/${diagDuration}\`, connections \`${connections}\`)${out.verdictReasons.length > 0 ? ` — ${out.verdictReasons.join('; ')}` : ''}`,
    ...(out.diagnosticCompleteness
      ? [`- **Diagnostic Completeness:** \`${out.diagnosticCompleteness.allRequestedComplete ? 'COMPLETE' : 'INCOMPLETE'}\``]
      : []),
    ...(out.verdictWarnings.length > 0 ? [`- **Warnings:** ${out.verdictWarnings.join('; ')}`] : []),
    ...(out.passes.wire?.status === 'INVALID_CLIENT_SATURATED' || out.passes.wire?.status === 'HOST_INTERFERENCE_DETECTED'
      ? [`- **Pass 1 Status:** \`${out.passes.wire.status}\` (${(out.passes.wire.saturatedTools ?? []).join(', ') || `siblingNoise=${out.passes.wire.interference?.clientSiblingNoisePct}%`})`]
      : []),
    `- **Commit:** \`${out.git.commit}${out.git.dirty ? '-dirty' : ''}\` | **Mode:** \`${mode}\` | **Runtime:** \`${out.runtimeVersion}\` | **dist:** \`${out.host.distFingerprint ?? 'src'}\` | **Pinning:** server=\`${pins.serverPin}\` client=\`${pins.clientPin}\` os=\`${pins.reservedPin}\` | **load:** \`${out.host.loadAvgStart} -> ${out.host.loadAvgEnd}\` (cap \`${out.host.loadCap}\` for \`${out.host.logicalCpus ?? '?'}\` CPUs)`,
    ...(coreSnapText ? [`- **Startup Core Busy Snapshot:** ${coreSnapText}`] : []),
    ...(serverCpuNote ? [`- **Server Core CPU:** ${serverCpuNote}`] : []),
    '',
    '## Summary',
    '',
    `- **Pass 1 Closed-Loop (wrk):** ${out.passes.wire?.wrk ? `${Math.round(out.passes.wire.wrk.rps)} rps (p50=${out.passes.wire.wrk.latency?.p50}, p99=${out.passes.wire.wrk.latency?.p99}, clientCPU=${out.passes.wire.wrk.clientCpuPct}%, peak1s=${out.passes.wire.interference?.wrk?.clientMaxSingleCpuPct ?? 'n/a'}%)` : 'n/a'}`,
    `- **Pass 1 ${out.passes.wire?.oha?.loadModel === 'open-loop' ? 'Open-Loop' : 'Closed-Loop'} (oha, basis=${out.passes.wire?.oha?.latencyBasis ?? (out.passes.wire?.oha?.loadModel === 'open-loop' ? 'scheduled_start_corrected' : 'observed_completion')}):** ${out.passes.wire?.oha ? `${out.passes.wire.oha.loadModel === 'open-loop' ? `rate=${out.passes.wire.oha.offeredRate} -> ` : ''}p50=${out.passes.wire.oha.latency?.p50}, p95=${out.passes.wire.oha.p95Ms}ms, p99=${out.passes.wire.oha.latency?.p99}, p99.9=${out.passes.wire.oha.latency?.p999}, goodput=${out.passes.wire.oha.rates?.goodputRps?.value ?? out.passes.wire.oha.rates?.goodputRps?.status ?? 'unavailable'}, serverCPU=${out.passes.wire.serverCpuUsPerReq} us/req, clientCPU=${out.passes.wire.oha.clientCpuPct}%, peak1s=${out.passes.wire.interference?.oha?.clientMaxSingleCpuPct ?? 'n/a'}%` : 'n/a'}`,
    ...(out.passes.wire?.oha?.actualObservedLatency
      ? [`  - *Observed completion latency (2xx):* p50=${out.passes.wire.oha.actualObservedLatency.p50 ?? 'n/a'}, p95=${out.passes.wire.oha.actualObservedLatency.p95 ?? 'n/a'}, p99=${out.passes.wire.oha.actualObservedLatency.p99 ?? 'n/a'}, p99.9=${out.passes.wire.oha.actualObservedLatency.p999 ?? 'n/a'}`]
      : []),
    ...(out.passes.wire?.oha?.scheduledStartToCompletionLatency
      ? [`  - *Scheduled-start corrected latency:* p50=${out.passes.wire.oha.scheduledStartToCompletionLatency.p50 ?? 'n/a'}, p95=${out.passes.wire.oha.scheduledStartToCompletionLatency.p95 ?? 'n/a'}, p99=${out.passes.wire.oha.scheduledStartToCompletionLatency.p99 ?? 'n/a'}, p99.9=${out.passes.wire.oha.scheduledStartToCompletionLatency.p999 ?? 'n/a'}`]
      : []),
    `- **Pass 2 PMU (perf stat):** ${out.passes.pmu?.status === 'OK' ? `${out.passes.pmu.instructionsPerReq} insn/req, ${out.passes.pmu.cyclesPerReq} cyc/req, IPC=${out.passes.pmu.ipc}, effGHz=${out.passes.pmu.userEffectiveGhz?.value ?? 'n/a'}, migrations=${out.passes.pmu.cpuMigrations ?? 'n/a'}, branchMiss=${out.passes.pmu.branchMissPct}%, minMux=${out.passes.pmu.minMuxPct ?? 'n/a'}%${typeof out.passes.pmu.frontendMinMuxPct === 'number' ? ` (feMux=${out.passes.pmu.frontendMinMuxPct}%)` : ''}${typeof out.passes.pmu.clientMaxSingleCpuPct === 'number' ? `, clientPeak1s=${out.passes.pmu.clientMaxSingleCpuPct}%` : ''}` : (out.passes.pmu?.status || 'skipped')}`,
    ...(out.passes.pmu?.tma
      ? [`- **Pass 2b Intel TMA L1:** Retiring=\`${out.passes.pmu.tma.retiringPct}%\`, BadSpec=\`${out.passes.pmu.tma.badSpecPct}%\`, Frontend=\`${out.passes.pmu.tma.frontendBoundPct}%\`, Backend=\`${out.passes.pmu.tma.backendBoundPct}%\` (minMux=\`${out.passes.pmu.tma.minMuxPct}%\`)`]
      : []),
    `- **Pass 4 Memory & GC [${out.passes.mem?.status ?? 'skipped'}]:** ${out.passes.mem?.gc && out.passes.mem.gc.status !== 'unsupported' ? `minor=${out.passes.mem.gc.minorCount}, major=${out.passes.mem.gc.majorCount}, totalPause=${out.passes.mem.gc.totalPauseMs}ms, maxPause=${out.passes.mem.gc.maxPauseMs}ms, malformedGC=${out.passes.mem.gc.malformedEvents ?? 0}, alloc/req=${out.passes.mem.gc.bytesAllocatedPerReq ?? 'n/a'}B, eventLoopP99 (process-lifetime)=${out.passes.mem?.eventLoop?.p99Ms ?? 'n/a'}ms, PSS=${out.passes.mem?.smapsAfter?.pssKb ?? 'n/a'}KB, USS=${out.passes.mem?.smapsAfter?.ussKb ?? 'n/a'}KB, VmHWM=${out.passes.mem?.vmHwmKb ?? 'n/a'}KB (approx), observerOverhead=${out.passes.mem?.observerOverhead?.overheadPct ?? 'n/a'}%` : `GC=unsupported (${rt}), eventLoopP99 (process-lifetime)=${out.passes.mem?.eventLoop?.p99Ms ?? 'n/a'}ms, PSS=${out.passes.mem?.smapsAfter?.pssKb ?? 'n/a'}KB, USS=${out.passes.mem?.smapsAfter?.ussKb ?? 'n/a'}KB, VmHWM=${out.passes.mem?.vmHwmKb ?? 'n/a'}KB (approx), observerOverhead=${out.passes.mem?.observerOverhead?.overheadPct ?? 'n/a'}%`}${out.passes.mem?.soak ? ` | soak=${out.passes.mem.soak.soakDurationSec ?? 'n/a'}s/${out.passes.mem.soak.minPlateauSec ?? 120}s horizonSatisfied=${out.passes.mem.soak.horizonSatisfied ?? false} slope=${out.passes.mem.soak.slopeKbPerMin ?? 'n/a'}KB/min assessment=${out.passes.mem.soak.assessment ?? 'n/a'}` : ''}${(out.passes.mem?.statusReasons ?? []).length > 0 ? ` | reasons=${out.passes.mem.statusReasons.join(',')}` : ''}`,
    `- **Host Telemetry:** thermal=\`${out.host.telemetryDelta?.thermalFreq?.status ?? 'n/a'}\` (${out.host.telemetryStart?.packageTempC?.value ?? 'n/a'}C -> ${out.host.telemetryEnd?.packageTempC?.value ?? 'n/a'}C, freq=${out.host.telemetryStart?.cpuFreqMhz?.value ?? 'n/a'} -> ${out.host.telemetryEnd?.cpuFreqMhz?.value ?? 'n/a'} MHz), PSI cpuSome=\`${out.host.telemetryDelta?.psiCpu?.somePct ?? 'n/a'}%\`, memSome=\`${out.host.telemetryDelta?.psiMemory?.somePct ?? 'n/a'}%\`, manifest=\`${out.scenarioManifest.manifestHash.slice(0, 12)}\``,
    `- **Pass 5 OS & Startup:** syscalls/req=${out.passes.os?.strace?.syscallsPerReq ?? 'n/a'}, cswch/s=${out.passes.os?.pidstat?.cswchPerSec ?? 'n/a'}, coldStart=${out.passes.os?.hyperfine?.medianMs ?? 'n/a'}ms`,
    ...((out.passes.wire?.rateSweep ?? []).length > 0
      ? [
          '',
          '## Open-Loop Rate Sweep (`oha`)',
          '',
          '| Load Factor | Offered RPS | Actual RPS | Goodput | Goodput Status | Latency Basis | Valid | p50 | p95 | p99 | p99.9 | Client CPU | Server CPU | Phase |',
          '| ---: | ---: | ---: | ---: | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
          ...out.passes.wire.rateSweep.map(
            (pt) => `| ${pt.factor}x | ${pt.offeredRate} | ${pt.rps} | ${pt.goodputRps ?? '-'} | ${pt.goodputStatus ?? 'unavailable'} | ${pt.latencyBasis ?? 'scheduled_start_corrected'} | ${pt.distributionIntegrityValid === true ? 'valid' : 'invalid'} | ${pt.p50 ?? '-'} | ${pt.p95Ms ?? '-'}ms | ${pt.p99 ?? '-'} | ${pt.p999 ?? '-'} | ${pt.clientCpuPct ?? '-'}% | ${pt.serverCpuPct ?? '-'}% | ${pt.phase ?? '-'} |`
          ),
        ]
      : []),
    '',
    '## Top CPU Hotspots (AI-Readable)',
    '',
    '| Rank | Self% | Total% | Function | Location |',
    '| ---: | ---: | ---: | --- | --- |',
    ...(out.passes.cpu?.hotspots ?? []).slice(0, 15).map((h, i) => `| ${i + 1} | ${h.selfPct}% | ${h.totalPct ?? '-'}% | \`${h.name}\` | \`${h.location || '-'}\` |`),
    ...(out.passes.cpu?.jitFlame?.status === 'OK'
      ? [
          '',
          '## Top Native + V8 JIT Frames (`perf inject --jit` + `inferno`)',
          '',
          `- **Open in Hotspot:** \`hotspot ${out.passes.cpu.jitFlame.dataPath}\``,
          '',
          '| Rank | Self% | Total% | Frame |',
          '| ---: | ---: | ---: | --- |',
          ...(out.passes.cpu.jitFlame.hotspots ?? []).slice(0, 15).map((h, i) => `| ${i + 1} | ${h.selfPct}% | ${h.totalPct ?? '-'}% | \`${h.name}\` |`),
        ]
      : []),
    '',
  ].join('\n');
}
