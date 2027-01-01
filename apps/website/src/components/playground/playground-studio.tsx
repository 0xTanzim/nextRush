'use client';

import { CodeEditor } from '@/components/playground/code-editor';
import {
  HeaderKvEditor,
  headerRowsToRecord,
  headersRecordToRows,
  type HeaderRow,
} from '@/components/studio/header-kv-editor';
import { RequestFlight3D } from '@/components/studio/request-flight-3d';
import { SplitPane } from '@/components/studio/split-pane';
import { StudioHeader } from '@/components/studio/studio-header';
import { XRayPanel } from '@/components/studio/xray-panel';
import { HighlightedBlock, SegmentedTabs } from '@/components/visuals';
import { Check, ChevronDown, ChevronUp, Copy, Share2, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSandboxWorkerUrl } from '@/lib/sandbox/base-path';
import {
  SANDBOX_DEFAULT_TIMEOUT_MS,
  type SandboxHttpMethod,
  type SandboxRequest,
  type SandboxRunResult,
  type SandboxTrack,
  type WorkerRequestMessage,
  type WorkerResponseMessage,
} from '@/lib/sandbox/contracts';
import { buildCurlCommand } from '@/lib/sandbox/curl';
import {
  formatJsonText,
  isRoutePillActive,
  isWriteMethod,
  materializeRoutePath,
  normalizeSandboxMethod,
  suggestJsonBody,
} from '@/lib/sandbox/ir-request';
import { PLAYGROUND_PRESETS, presetToProject } from '@/lib/sandbox/presets';
import { decodeShareHash, encodeShareHash } from '@/lib/sandbox/share';

type InspectorTab = 'response' | 'flight' | 'xray' | 'error' | 'curl' | 'console';
type MobilePane = 'code' | 'run' | 'flight';

function formatJsonBody(body: string, contentType: string): { text: string; isJson: boolean } {
  if (!body) return { text: '', isJson: false };
  if (contentType.includes('application/json') || body.trimStart().startsWith('{') || body.trimStart().startsWith('[')) {
    try {
      return { text: JSON.stringify(JSON.parse(body), null, 2), isJson: true };
    } catch {
      return { text: body, isJson: false };
    }
  }
  return { text: body, isJson: false };
}

function buildAiContext(
  filename: string,
  code: string,
  request: SandboxRequest,
  result: SandboxRunResult | null,
): string {
  const parts = [
    `NextRush Playground snapshot (${filename})`,
    '',
    '```ts',
    code.trim(),
    '```',
    '',
    `Request: ${request.method} ${request.path}`,
  ];
  if (Object.keys(request.headers).length > 0) {
    parts.push(`Request headers: ${JSON.stringify(request.headers)}`);
  }
  if (request.body) {
    parts.push(`Request body:\n${request.body}`);
  }
  if (result) {
    parts.push('', `Response status: ${result.status} (${result.durationMs} ms)`);
    if (result.xray?.planHash) parts.push(`Compiled IR planHash: ${result.xray.planHash}`);
    if (result.compileError) parts.push(`Compile error: ${result.compileError}`);
    if (result.runtimeError) parts.push(`Runtime error: ${result.runtimeError}`);
    if (result.body) parts.push(`Response body:\n${result.body}`);
  }
  return parts.join('\n');
}

const DEFAULT_PRESET = PLAYGROUND_PRESETS[0];

export function PlaygroundStudio() {
  const [presetId, setPresetId] = useState(DEFAULT_PRESET.id);
  const [track, setTrack] = useState<SandboxTrack>(DEFAULT_PRESET.track);
  const [filename, setFilename] = useState(DEFAULT_PRESET.filename);
  const [code, setCode] = useState(DEFAULT_PRESET.code);
  const [method, setMethod] = useState<SandboxHttpMethod>(DEFAULT_PRESET.request.method);
  const [path, setPath] = useState(DEFAULT_PRESET.request.path);
  const [headerRows, setHeaderRows] = useState<HeaderRow[]>(() =>
    headersRecordToRows(DEFAULT_PRESET.request.headers),
  );
  const [bodyText, setBodyText] = useState(DEFAULT_PRESET.request.body ?? '');
  const [showReqDrawer, setShowReqDrawer] = useState(false);

  const [productionMode, setProductionMode] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('response');
  const [mobilePane, setMobilePane] = useState<MobilePane>('code');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<SandboxRunResult | null>(null);
  const [previousPlanHash, setPreviousPlanHash] = useState<string | undefined>(undefined);
  const [runFlashKey, setRunFlashKey] = useState(0);
  const [shareState, setShareState] = useState<'idle' | 'copied' | 'error'>('idle');
  const [aiCopied, setAiCopied] = useState(false);
  const [curlCopied, setCurlCopied] = useState(false);

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(1);
  const timeoutRef = useRef<number | null>(null);
  const runStartVisualRef = useRef(0);
  const bootedRef = useRef(false);
  const lastHashRef = useRef<string | undefined>(undefined);

  const activeRequest = useMemo<SandboxRequest>(
    () => ({
      method,
      path,
      headers: headerRowsToRecord(headerRows),
      body: bodyText || undefined,
    }),
    [bodyText, headerRows, method, path],
  );

  const curlCommand = useMemo(() => buildCurlCommand(activeRequest), [activeRequest]);

  const clearWatchdog = useCallback(() => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  const disposeWorker = useCallback(() => {
    clearWatchdog();
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }
  }, [clearWatchdog]);

  const finishRun = useCallback((nextResult: SandboxRunResult) => {
    const elapsed = performance.now() - runStartVisualRef.current;
    const minVisualMs = Math.max(0, 180 - elapsed);
    window.setTimeout(() => {
      setRunning(false);
      setResult(nextResult);
      setRunFlashKey((k) => k + 1);
      if (nextResult.xray?.planHash) {
        if (lastHashRef.current && lastHashRef.current !== nextResult.xray.planHash) {
          setPreviousPlanHash(lastHashRef.current);
        }
        lastHashRef.current = nextResult.xray.planHash;
      }
      if (nextResult.compileError || nextResult.runtimeError) {
        setInspectorTab('error');
      }
    }, minVisualMs);
  }, []);

  const ensureWorker = useCallback(() => {
    if (workerRef.current) return workerRef.current;
    const worker = new Worker(getSandboxWorkerUrl(), { type: 'module' });
    worker.onmessage = (event: MessageEvent<WorkerResponseMessage>) => {
      const msg = event.data;
      if (msg.type === 'result' && msg.id === reqIdRef.current) {
        clearWatchdog();
        finishRun(msg.result);
      }
    };
    worker.onerror = (err) => {
      clearWatchdog();
      finishRun({
        ok: false,
        status: 0,
        statusText: 'Worker Error',
        headers: {},
        body: '',
        contentType: 'text/plain',
        durationMs: 0,
        traceEvents: [],
        logs: [],
        runtimeError: err.message || 'Sandbox worker crashed.',
      });
      disposeWorker();
    };
    workerRef.current = worker;
    return worker;
  }, [clearWatchdog, disposeWorker, finishRun]);

  useEffect(() => {
    return () => disposeWorker();
  }, [disposeWorker]);

  const runSnapshot = useCallback(
    (snapshot: {
      code: string;
      request: SandboxRequest;
      production: boolean;
    }) => {
      clearWatchdog();
      const worker = ensureWorker();
      const nextId = reqIdRef.current + 1;
      reqIdRef.current = nextId;
      runStartVisualRef.current = performance.now();
      setRunning(true);

      const message: WorkerRequestMessage = {
        type: 'run',
        id: nextId,
        code: snapshot.code,
        request: snapshot.request,
        production: snapshot.production,
      };
      worker.postMessage(message);

      timeoutRef.current = window.setTimeout(() => {
        if (reqIdRef.current !== nextId) return;
        disposeWorker();
        finishRun({
          ok: false,
          status: 408,
          statusText: 'Timeout',
          headers: {},
          body: '',
          contentType: 'text/plain',
          durationMs: SANDBOX_DEFAULT_TIMEOUT_MS,
          traceEvents: [],
          logs: [],
          runtimeError: `Execution exceeded ${SANDBOX_DEFAULT_TIMEOUT_MS} ms and the worker was terminated.`,
        });
      }, SANDBOX_DEFAULT_TIMEOUT_MS);
    },
    [clearWatchdog, disposeWorker, ensureWorker, finishRun],
  );

  const handleRun = useCallback(
    (overrideProduction?: boolean) => {
      runSnapshot({
        code,
        request: activeRequest,
        production: overrideProduction ?? productionMode,
      });
    },
    [activeRequest, code, productionMode, runSnapshot],
  );

  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    void (async () => {
      const shared = await decodeShareHash(window.location.hash);
      if (shared) {
        const entryCode = shared.files[shared.entry] ?? '';
        setPresetId('custom');
        setTrack(shared.track);
        setFilename(shared.entry);
        setCode(entryCode);
        setMethod(shared.request.method);
        setPath(shared.request.path);
        setHeaderRows(headersRecordToRows(shared.request.headers));
        setBodyText(shared.request.body ?? '');
        runSnapshot({ code: entryCode, request: shared.request, production: false });
        return;
      }
      runSnapshot({ code: DEFAULT_PRESET.code, request: DEFAULT_PRESET.request, production: false });
    })();
  }, [runSnapshot]);

  const applyPreset = (id: string) => {
    const preset = PLAYGROUND_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    const project = presetToProject(preset);
    setPresetId(preset.id);
    setTrack(project.track);
    setFilename(project.entry);
    setCode(preset.code);
    setMethod(project.request.method);
    setPath(project.request.path);
    setHeaderRows(headersRecordToRows(project.request.headers));
    setBodyText(project.request.body ?? '');
    setShowReqDrawer(Object.keys(project.request.headers).length > 0 || Boolean(project.request.body));
    setInspectorTab('response');
    runSnapshot({ code: preset.code, request: project.request, production: productionMode });
  };

  const applyCompiledRoute = (routeMethod: string, routePattern: string) => {
    const nextMethod = normalizeSandboxMethod(routeMethod);
    const nextPath = materializeRoutePath(routePattern);
    const write = isWriteMethod(nextMethod);
    const suggestedBody = write ? suggestJsonBody(nextMethod, routePattern) : undefined;
    const nextBody = write ? (bodyText.trim().length > 0 ? bodyText : (suggestedBody ?? '')) : '';

    let nextRows = headerRows;
    if (write && !headerRows.some((r) => r.key.toLowerCase() === 'content-type' && r.enabled)) {
      nextRows = [
        ...headerRows,
        {
          id: `hdr-ct-${Date.now()}`,
          key: 'content-type',
          value: 'application/json',
          enabled: true,
        },
      ];
    }

    setMethod(nextMethod);
    setPath(nextPath);
    setBodyText(nextBody);
    setHeaderRows(nextRows);
    if (write) setShowReqDrawer(true);

    runSnapshot({
      code,
      request: {
        method: nextMethod,
        path: nextPath,
        headers: headerRowsToRecord(nextRows),
        body: nextBody || undefined,
      },
      production: productionMode,
    });
  };

  const handleReset = () => {
    const fallback = PLAYGROUND_PRESETS.find((p) => p.id === presetId) ?? DEFAULT_PRESET;
    disposeWorker();
    applyPreset(fallback.id);
  };

  const handleShare = async () => {
    try {
      const hash = await encodeShareHash({
        version: 1,
        track,
        entry: filename,
        files: { [filename]: code },
        request: activeRequest,
      });
      const url = `${window.location.origin}${window.location.pathname}${hash}`;
      window.history.replaceState(null, '', hash);
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        // Ignore restricted clipboard environments after updating URL hash.
      }
      setShareState('copied');
      window.setTimeout(() => setShareState('idle'), 1800);
    } catch {
      setShareState('error');
      window.setTimeout(() => setShareState('idle'), 2000);
    }
  };

  const handleCopyForAi = async () => {
    try {
      await navigator.clipboard.writeText(buildAiContext(filename, code, activeRequest, result));
      setAiCopied(true);
      window.setTimeout(() => setAiCopied(false), 1800);
    } catch {
      setAiCopied(false);
    }
  };

  const formattedBody = result ? formatJsonBody(result.body, result.contentType) : { text: '', isJson: false };
  const isHtml = Boolean(result?.contentType.includes('text/html'));
  const errorCount = result && (result.compileError || result.runtimeError || result.errorEnvelope) ? 1 : 0;
  const xrayWarningCount = result?.xray
    ? result.xray.doctorFindings.length + result.xray.securityFindings.length
    : 0;
  const xrayHashChanged = Boolean(
    previousPlanHash && result?.xray?.planHash && previousPlanHash !== result.xray.planHash,
  );

  return (
    <div className="ds-studio-shell text-[var(--ds-fg)]">
      <StudioHeader
        mode="playground"
        backHref="/docs"
        backLabel="Docs"
        onReset={handleReset}
        onRun={() => handleRun()}
        onCopyForAi={handleCopyForAi}
        aiCopied={aiCopied}
        running={running}
        runFlashKey={runFlashKey}
        lastDurationMs={result?.durationMs}
        selector={
          <select
            aria-label="Choose example preset"
            value={presetId}
            onChange={(e) => applyPreset(e.target.value)}
            className="ds-focus h-8 w-full max-w-[7.5rem] cursor-pointer truncate rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 text-xs font-medium text-[var(--ds-fg)] sm:max-w-[15rem] sm:px-2.5"
          >
            {presetId === 'custom' ? <option value="custom">Shared snippet</option> : null}
            {PLAYGROUND_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.track === 'class' ? '@ ' : 'ƒ '}
                {preset.title}
              </option>
            ))}
          </select>
        }
        extraActions={
          <button
            type="button"
            onClick={handleShare}
            aria-label="Copy shareable URL"
            className="ds-focus ds-btn-press inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-2.5 text-xs font-medium text-[var(--ds-fg-secondary)] hover:border-[var(--ds-line-strong)] hover:text-[var(--ds-fg)]"
          >
            {shareState === 'copied' ? (
              <Check className="ds-micro-pop size-3.5 text-[var(--ds-ok-text)]" aria-hidden="true" />
            ) : (
              <Share2 className="size-3.5" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">
              {shareState === 'copied' ? 'Copied' : shareState === 'error' ? 'Error' : 'Share'}
            </span>
          </button>
        }
      />

      <div className="flex min-h-0 flex-col overflow-hidden">
        <div className="flex items-center border-b border-[var(--ds-line)] bg-[var(--ds-sidebar)] px-3 py-2 lg:hidden">
          <SegmentedTabs
            ariaLabel="Mobile playground panes"
            value={mobilePane}
            onChange={setMobilePane}
            items={[
              { id: 'code', label: 'Code' },
              { id: 'run', label: 'Run' },
              { id: 'flight', label: 'Flight 3D' },
            ]}
          />
        </div>

        <SplitPane
          initialRatio={0.5}
          left={
            <section
              aria-label="Code editor pane"
              className={`min-h-0 min-w-0 flex-1 flex-col bg-[var(--ds-code)] lg:flex ${
                mobilePane === 'code' ? 'flex' : 'hidden'
              }`}
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2 font-mono text-[11px] text-[var(--ds-fg-muted)]">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="rounded border border-[var(--ds-info-border)] bg-[var(--ds-info-wash)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ds-info-text)]">
                    TS
                  </span>
                  <span className="truncate font-medium text-[var(--ds-fg)]">{filename}</span>
                  <span
                    className={`hidden rounded border px-1.5 py-0.5 text-[10px] font-medium sm:inline-flex ${
                      track === 'class'
                        ? 'border-[var(--ds-cls-border)] bg-[var(--ds-cls-wash)] text-[var(--ds-cls-text)]'
                        : 'border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] text-[var(--ds-fn-text)]'
                    }`}
                  >
                    {track === 'class' ? '@ Class-Based' : 'ƒ Functional'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(code);
                    } catch {
                      return;
                    }
                  }}
                  aria-label="Copy source code"
                  className="ds-focus inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[11px] text-[var(--ds-fg-muted)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
                >
                  <Copy className="size-3" aria-hidden="true" />
                  Copy
                </button>
              </div>
              <CodeEditor value={code} onChange={setCode} onRun={() => handleRun()} />
              <div className="flex items-center justify-between border-t border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-1.5 font-mono text-[10px] text-[var(--ds-fg-subtle)]">
                <span>esbuild-wasm · nextrush/ax X-Ray · Zero Server</span>
                <span className="hidden sm:inline">Ctrl / Cmd + Enter</span>
              </div>
            </section>
          }
          right={
            <section
              aria-label="Request and X-Ray inspector pane"
              className={`min-h-0 min-w-0 flex-1 flex-col bg-[var(--ds-card)] lg:flex ${
                mobilePane === 'code' ? 'hidden' : 'flex'
              }`}
            >
              <div className="border-b border-[var(--ds-line)] bg-[var(--ds-sidebar)] p-3">
                <div className="flex items-center gap-2">
                  <select
                    aria-label="HTTP method"
                    value={method}
                    onChange={(e) => setMethod(e.target.value as SandboxHttpMethod)}
                    className="ds-focus h-9 cursor-pointer rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-2.5 font-mono text-xs font-semibold text-[var(--ds-fg)]"
                  >
                    {(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const).map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>

                  <input
                    aria-label="Request path"
                    type="text"
                    value={path}
                    onChange={(e) => setPath(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleRun();
                    }}
                    className="ds-focus h-9 min-w-0 flex-1 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-3 font-mono text-xs text-[var(--ds-fg)]"
                  />

                  <button
                    type="button"
                    onClick={() => setShowReqDrawer((v) => !v)}
                    aria-expanded={showReqDrawer}
                    className="ds-focus ds-btn-press inline-flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-2.5 text-xs font-medium text-[var(--ds-fg-secondary)] hover:text-[var(--ds-fg)]"
                  >
                    Headers/Body
                    {showReqDrawer ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                  </button>
                </div>

                {result?.xray?.routes && result.xray.routes.length > 0 ? (
                  <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5 ds-thin-scroll">
                    <span className="inline-flex shrink-0 items-center gap-1 pr-1 font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                      <Sparkles className="size-3 text-[var(--ds-fn-text)]" aria-hidden="true" />
                      IR routes
                    </span>
                    {result.xray.routes.slice(0, 8).map((route) => {
                      const active = isRoutePillActive(route, method, path);
                      return (
                        <button
                          key={`${route.method}:${route.path}`}
                          type="button"
                          onClick={() => applyCompiledRoute(route.method, route.path)}
                          className={`ds-focus ds-btn-press inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11px] transition-colors ${
                            active
                              ? 'border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] text-[var(--ds-fg)]'
                              : 'border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-secondary)] hover:border-[var(--ds-line-strong)] hover:text-[var(--ds-fg)]'
                          }`}
                        >
                          <span className="font-semibold text-[var(--ds-fn-text)]">{route.method}</span>
                          <span>{route.path}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {showReqDrawer ? (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <HeaderKvEditor rows={headerRows} onChange={setHeaderRows} />
                    <div className="block">
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-muted)]">
                          Request body
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              const sample = suggestJsonBody('POST', path);
                              if (sample) setBodyText(sample);
                            }}
                            className="ds-focus cursor-pointer rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ds-fg-secondary)] hover:text-[var(--ds-fg)]"
                          >
                            Fill JSON
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const formatted = formatJsonText(bodyText);
                              if (formatted !== null) setBodyText(formatted);
                            }}
                            className="ds-focus cursor-pointer rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ds-fg-secondary)] hover:text-[var(--ds-fg)]"
                          >
                            Format
                          </button>
                        </div>
                      </div>
                      <textarea
                        aria-label="Request body"
                        rows={4}
                        value={bodyText}
                        onChange={(e) => setBodyText(e.target.value)}
                        placeholder='{ "email": "ada@nextrush.dev" }'
                        className="ds-focus w-full rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-2 font-mono text-[11px] text-[var(--ds-fg)]"
                      />
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="hidden flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] px-3 py-2 lg:flex">
                <div className="ds-thin-scroll overflow-x-auto">
                  <SegmentedTabs
                    ariaLabel="Inspector tabs"
                    value={inspectorTab}
                    onChange={setInspectorTab}
                    items={[
                      { id: 'response', label: 'Response', badge: result && result.status > 0 ? String(result.status) : undefined },
                      { id: 'flight', label: 'Flight 3D' },
                      {
                        id: 'xray',
                        label: xrayHashChanged ? 'X-Ray IR Δ' : 'X-Ray IR',
                        badge: result?.xray
                          ? xrayWarningCount > 0
                            ? `${result.xray.routeCount}!`
                            : String(result.xray.routeCount)
                          : undefined,
                      },
                      { id: 'error', label: 'Error', badge: errorCount > 0 ? String(errorCount) : undefined },
                      { id: 'curl', label: 'cURL' },
                      { id: 'console', label: 'Console', badge: result && result.logs.length > 0 ? String(result.logs.length) : undefined },
                    ]}
                  />
                </div>
              </div>

              <div className="ds-thin-scroll min-h-0 flex-1 overflow-auto p-4">
                {(mobilePane === 'flight' ? 'flight' : inspectorTab) === 'flight' ? (
                  <RequestFlight3D request={activeRequest} result={result} runFlashKey={runFlashKey} />
                ) : !result ? (
                  <p className="text-xs text-[var(--ds-fg-muted)]">
                    {running ? 'Booting isolated sandbox worker...' : 'Press Run to execute your app.'}
                  </p>
                ) : inspectorTab === 'response' ? (
                  <div key={runFlashKey} className="ds-run-flash space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[var(--ds-fg-muted)]">
                      <span>
                        {result.matchedRoute ? (
                          <>
                            Matched <code className="ds-api">{result.matchedRoute}</code>
                          </>
                        ) : (
                          result.xray?.explainSummary ?? 'No route matched'
                        )}
                      </span>
                      <span
                        className={`ds-tabular rounded border px-1.5 py-0.5 font-semibold ${
                          result.ok
                            ? 'border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] text-[var(--ds-ok-text)]'
                            : 'border-[var(--ds-err-border)] bg-[var(--ds-err-wash)] text-[var(--ds-err-text)]'
                        }`}
                      >
                        HTTP {result.status || 'ERR'} · {result.durationMs} ms
                      </span>
                    </div>
                    {isHtml ? (
                      <iframe
                        title="Sandboxed HTML preview"
                        sandbox="allow-scripts"
                        srcDoc={result.body}
                        className="h-72 w-full rounded-xl border border-[var(--ds-line)] bg-white"
                      />
                    ) : (
                      <div className="overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)]">
                        <pre className="ds-thin-scroll m-0 overflow-x-auto p-4 font-mono text-xs leading-relaxed">
                          <code>
                            {formattedBody.isJson ? (
                              <HighlightedBlock code={formattedBody.text} mode="json" />
                            ) : (
                              <span className="text-[var(--ds-fg)]">
                                {formattedBody.text || '(empty response body)'}
                              </span>
                            )}
                          </code>
                        </pre>
                      </div>
                    )}
                  </div>
                ) : inspectorTab === 'xray' ? (
                  <XRayPanel
                    xray={result.xray}
                    previousHash={previousPlanHash}
                    onSelectRoute={(m, p) => {
                      applyCompiledRoute(m, p);
                      setInspectorTab('response');
                    }}
                  />
                ) : inspectorTab === 'error' ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-[var(--ds-fg-muted)]">
                        Envelope redaction mode
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const nextProd = !productionMode;
                          setProductionMode(nextProd);
                          handleRun(nextProd);
                        }}
                        className="ds-focus ds-btn-press cursor-pointer rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--ds-fg)] hover:border-[var(--ds-line-strong)]"
                      >
                        {productionMode ? 'Production (redacted)' : 'Development (with fix)'}
                      </button>
                    </div>
                    {result.compileError || result.runtimeError ? (
                      <div className="rounded-xl border border-[var(--ds-err-border)] bg-[var(--ds-err-wash)] p-3.5 font-mono text-xs leading-relaxed text-[var(--ds-err-text)]">
                        {result.compileError ?? result.runtimeError}
                      </div>
                    ) : result.errorEnvelope ? (
                      <div className="overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)]">
                        <pre className="ds-thin-scroll m-0 overflow-x-auto p-4 font-mono text-xs leading-relaxed">
                          <code>
                            <HighlightedBlock
                              mode="json"
                              code={JSON.stringify(result.errorEnvelope, null, 2)}
                            />
                          </code>
                        </pre>
                      </div>
                    ) : (
                      <p className="text-xs text-[var(--ds-fg-muted)]">
                        No errors on this run. Try toggling off the Authorization header in Middleware &amp; 401.
                      </p>
                    )}
                  </div>
                ) : inspectorTab === 'curl' ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[11px] text-[var(--ds-fg-muted)]">
                        Reproduce locally against port 3000
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(curlCommand);
                            setCurlCopied(true);
                            window.setTimeout(() => setCurlCopied(false), 1600);
                          } catch {
                            setCurlCopied(false);
                          }
                        }}
                        className="ds-focus ds-btn-press inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] px-2.5 py-1 text-xs font-medium text-[var(--ds-fg)]"
                      >
                        {curlCopied ? <Check className="size-3.5 text-[var(--ds-ok-text)]" /> : <Copy className="size-3.5" />}
                        {curlCopied ? 'Copied' : 'Copy cURL'}
                      </button>
                    </div>
                    <div className="overflow-hidden rounded-xl border border-[var(--ds-term-line)] bg-[var(--ds-term-bg)] p-4">
                      <pre className="ds-thin-scroll m-0 overflow-x-auto font-mono text-xs leading-relaxed text-[var(--ds-term-fg)]">
                        <code>{curlCommand}</code>
                      </pre>
                    </div>
                  </div>
                ) : result.logs.length === 0 ? (
                  <p className="text-xs text-[var(--ds-fg-muted)]">No console output captured.</p>
                ) : (
                  <ul className="space-y-1.5 font-mono text-xs">
                    {result.logs.map((entry, idx) => (
                      <li
                        key={`${entry.timestampMs}-${idx}`}
                        className="flex items-start justify-between gap-3 rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] px-3 py-2"
                      >
                        <span
                          className={
                            entry.level === 'error'
                              ? 'text-[var(--ds-err-text)]'
                              : entry.level === 'warn'
                                ? 'text-[var(--ds-warn-text)]'
                                : 'text-[var(--ds-fg)]'
                          }
                        >
                          {entry.message}
                        </span>
                        <span className="ds-tabular shrink-0 text-[10px] text-[var(--ds-fg-subtle)]">
                          {entry.timestampMs.toFixed(1)} ms
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          }
        />
      </div>
    </div>
  );
}
