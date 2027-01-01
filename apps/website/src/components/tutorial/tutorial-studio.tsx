'use client';

import { CodeEditor } from '@/components/playground/code-editor';
import { ChapterVisualizer } from '@/components/studio/chapter-visualizer';
import { RequestFlight3D } from '@/components/studio/request-flight-3d';
import { StudioHeader } from '@/components/studio/studio-header';
import { XRayPanel } from '@/components/studio/xray-panel';
import { HighlightedBlock, SegmentedTabs } from '@/components/visuals';
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Circle,
  Eye,
  Lightbulb,
  Maximize2,
  Sparkles,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSandboxWorkerUrl } from '@/lib/sandbox/base-path';
import {
  SANDBOX_DEFAULT_TIMEOUT_MS,
  type SandboxRunResult,
  type WorkerRequestMessage,
  type WorkerResponseMessage,
} from '@/lib/sandbox/contracts';
import { encodeShareHash } from '@/lib/sandbox/share';
import {
  getChapterStorageKey,
  getCompletedChaptersKey,
  getTutorialChapter,
  TUTORIAL_CHAPTERS,
} from '@/lib/tutorial/chapters';

type InspectorTab = 'checks' | 'flight' | 'xray' | 'response';
type MobilePane = 'lesson' | 'code' | 'checks' | 'flight';

function formatBody(body: string, contentType: string): { text: string; isJson: boolean } {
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

function markChapterCompleted(slug: string): void {
  try {
    const key = getCompletedChaptersKey();
    const raw = window.localStorage.getItem(key);
    const list: string[] = raw ? (JSON.parse(raw) as string[]) : [];
    if (!Array.isArray(list) || list.includes(slug)) return;
    window.localStorage.setItem(key, JSON.stringify([...list, slug]));
  } catch {
    return;
  }
}

export function TutorialStudio({ slug }: { readonly slug: string }) {
  const chapter = getTutorialChapter(slug) ?? TUTORIAL_CHAPTERS[0];
  const router = useRouter();

  const chapterIndex = TUTORIAL_CHAPTERS.findIndex((c) => c.slug === chapter.slug);
  const nextChapter =
    chapterIndex >= 0 && chapterIndex < TUTORIAL_CHAPTERS.length - 1
      ? TUTORIAL_CHAPTERS[chapterIndex + 1]
      : null;

  const [code, setCode] = useState(chapter.starterCode);
  const [showingSolution, setShowingSolution] = useState(false);
  const [showVisual, setShowVisual] = useState(false);
  const [draftBeforeSolution, setDraftBeforeSolution] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<SandboxRunResult | null>(null);
  const [previousPlanHash, setPreviousPlanHash] = useState<string | undefined>(undefined);
  const [runFlashKey, setRunFlashKey] = useState(0);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('checks');
  const [mobilePane, setMobilePane] = useState<MobilePane>('lesson');
  const [aiCopied, setAiCopied] = useState(false);
  const [pulseKey, setPulseKey] = useState(0);

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const timeoutRef = useRef<number | null>(null);
  const debounceRef = useRef<number | null>(null);
  const runStartVisualRef = useRef(0);
  const hydratedRef = useRef(false);
  const lastAllPassRef = useRef(false);
  const lastHashRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!showVisual) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowVisual(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showVisual]);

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
    return () => {
      disposeWorker();
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    };
  }, [disposeWorker]);

  const executeCode = useCallback(
    (source: string) => {
      clearWatchdog();
      const worker = ensureWorker();
      const nextId = reqIdRef.current + 1;
      reqIdRef.current = nextId;
      runStartVisualRef.current = performance.now();
      setRunning(true);

      const message: WorkerRequestMessage = {
        type: 'run',
        id: nextId,
        code: source,
        request: chapter.request,
        production: false,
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
    [chapter.request, clearWatchdog, disposeWorker, ensureWorker, finishRun],
  );

  useEffect(() => {
    hydratedRef.current = true;
    const raf = window.requestAnimationFrame(() => {
      let initial = chapter.starterCode;
      try {
        const saved = window.localStorage.getItem(getChapterStorageKey(chapter.slug));
        if (saved && saved.trim().length > 0) initial = saved;
      } catch {
        initial = chapter.starterCode;
      }
      setCode(initial);
      setShowingSolution(false);
      setDraftBeforeSolution(null);
      lastAllPassRef.current = false;
      disposeWorker();
      executeCode(initial);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [chapter.slug, chapter.starterCode, disposeWorker, executeCode]);

  const handleCodeChange = useCallback(
    (next: string) => {
      setCode(next);
      if (showingSolution) setShowingSolution(false);
      if (!hydratedRef.current) return;
      try {
        window.localStorage.setItem(getChapterStorageKey(chapter.slug), next);
      } catch {
        // Ignore storage errors in private mode.
      }
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
      debounceRef.current = window.setTimeout(() => {
        executeCode(next);
      }, 450);
    },
    [chapter.slug, executeCode, showingSolution],
  );

  const checkpointStates = useMemo(() => {
    return chapter.checkpoints.map((cp) => ({
      ...cp,
      passed: result ? cp.check(result) : false,
    }));
  }, [chapter.checkpoints, result]);

  const passedCount = checkpointStates.filter((cp) => cp.passed).length;
  const allPassed = passedCount === checkpointStates.length && checkpointStates.length > 0;

  useEffect(() => {
    if (allPassed && !lastAllPassRef.current) {
      markChapterCompleted(chapter.slug);
      setPulseKey((k) => k + 1);
    }
    lastAllPassRef.current = allPassed;
  }, [allPassed, chapter.slug]);

  const handleReset = () => {
    disposeWorker();
    try {
      window.localStorage.removeItem(getChapterStorageKey(chapter.slug));
    } catch {
      // Ignore storage errors.
    }
    setShowingSolution(false);
    setDraftBeforeSolution(null);
    setCode(chapter.starterCode);
    lastAllPassRef.current = false;
    executeCode(chapter.starterCode);
  };

  const handleToggleSolution = () => {
    if (!showingSolution) {
      setDraftBeforeSolution(code);
      setShowingSolution(true);
      setCode(chapter.solutionCode);
      executeCode(chapter.solutionCode);
    } else {
      const restore = draftBeforeSolution ?? chapter.starterCode;
      setShowingSolution(false);
      setDraftBeforeSolution(null);
      setCode(restore);
      executeCode(restore);
    }
  };

  const handleOpenInPlayground = async () => {
    try {
      const hash = await encodeShareHash({
        version: 1,
        track: chapter.track,
        entry: chapter.filename,
        files: { [chapter.filename]: code },
        request: chapter.request,
      });
      router.push(`/playground${hash}`);
    } catch {
      router.push('/playground');
    }
  };

  const handleCopyForAi = async () => {
    const failing = checkpointStates.filter((c) => !c.passed).map((c) => `- [ ] ${c.label} (hint: ${c.hint})`);
    const text = [
      `NextRush Tutorial ${chapter.number}: ${chapter.title}`,
      `Goal: ${chapter.summary}`,
      '',
      '```ts',
      code.trim(),
      '```',
      '',
      `Request: ${chapter.request.method} ${chapter.request.path}`,
      `Status: ${result?.status ?? 'not run'}`,
      result?.xray?.planHash ? `planHash: ${result.xray.planHash}` : '',
      failing.length > 0 ? `Failing checkpoints:\n${failing.join('\n')}` : 'All checkpoints passing.',
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setAiCopied(true);
      window.setTimeout(() => setAiCopied(false), 1800);
    } catch {
      setAiCopied(false);
    }
  };

  const formattedBody = result ? formatBody(result.body, result.contentType) : { text: '', isJson: false };

  return (
    <div className="ds-studio-shell text-[var(--ds-fg)]">
      <StudioHeader
        mode="tutorial"
        backHref="/tutorial"
        backLabel="Chapters"
        onSwitchToOtherMode={handleOpenInPlayground}
        onReset={handleReset}
        onRun={() => executeCode(code)}
        onCopyForAi={handleCopyForAi}
        aiCopied={aiCopied}
        running={running}
        runFlashKey={runFlashKey}
        lastDurationMs={result?.durationMs}
        selector={
          <select
            aria-label="Jump to tutorial chapter"
            value={chapter.slug}
            onChange={(e) => router.push(`/tutorial/${e.target.value}`)}
            className="ds-focus h-8 w-full max-w-[8rem] cursor-pointer truncate rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 text-xs font-medium text-[var(--ds-fg)] sm:max-w-[16rem] sm:px-2.5"
          >
            {TUTORIAL_CHAPTERS.map((ch) => (
              <option key={ch.slug} value={ch.slug}>
                {ch.number} · {ch.title}
              </option>
            ))}
          </select>
        }
        extraActions={
          <button
            type="button"
            onClick={handleToggleSolution}
            aria-pressed={showingSolution}
            className={`ds-focus ds-btn-press hidden min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium sm:inline-flex ${
              showingSolution
                ? 'border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] text-[var(--ds-ok-text)]'
                : 'border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-secondary)] hover:text-[var(--ds-fg)]'
            }`}
          >
            <Eye className="size-3.5" aria-hidden="true" />
            {showingSolution ? 'Draft' : 'Solution'}
          </button>
        }
      />

      <div className="flex min-h-0 flex-col overflow-hidden">
        <div className="flex items-center border-b border-[var(--ds-line)] bg-[var(--ds-sidebar)] px-3 py-2 lg:hidden">
          <SegmentedTabs
            ariaLabel="Mobile tutorial panes"
            value={mobilePane}
            onChange={(next) => {
              setMobilePane(next);
              if (next === 'checks' || next === 'flight') {
                setInspectorTab(next);
              }
            }}
            items={[
              { id: 'lesson', label: 'Lesson' },
              { id: 'code', label: 'Code' },
              { id: 'checks', label: 'Checks', badge: `${passedCount}/${checkpointStates.length}` },
              { id: 'flight', label: 'Flight 3D' },
            ]}
          />
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(19rem,0.9fr)_minmax(0,1.2fr)_minmax(19rem,0.9fr)]">
          <aside
            aria-label="Lesson instructions"
            className={`ds-thin-scroll min-h-0 min-w-0 flex-col justify-between overflow-auto border-b border-[var(--ds-line)] bg-[var(--ds-page)] p-5 lg:flex lg:border-r lg:border-b-0 ${
              mobilePane === 'lesson' ? 'flex' : 'hidden'
            }`}
          >
            <div className="space-y-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                  <span className="ds-tabular font-semibold text-[var(--ds-fn-text)]">
                    Chapter {chapter.number} / {TUTORIAL_CHAPTERS.length}
                  </span>
                  <span className="text-[var(--ds-fg-subtle)]">·</span>
                  <span className="text-[var(--ds-fg-muted)]">{chapter.duration}</span>
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                      chapter.track === 'class'
                        ? 'border-[var(--ds-cls-border)] bg-[var(--ds-cls-wash)] text-[var(--ds-cls-text)]'
                        : 'border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] text-[var(--ds-fn-text)]'
                    }`}
                  >
                    {chapter.track === 'class' ? '@ Class-Based' : 'ƒ Functional'}
                  </span>
                </div>
                <h1 className="mt-2 text-xl font-semibold tracking-tight text-[var(--ds-fg)]">
                  {chapter.title}
                </h1>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                  {chapter.summary}
                </p>
              </div>

              <div className="rounded-xl border border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--ds-fg)]">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ds-fn-text)]">
                  Why it matters
                </span>
                <p className="mt-1 text-[var(--ds-fg-secondary)]">{chapter.whyItMatters}</p>
              </div>

              <button
                type="button"
                onClick={() => setShowVisual(true)}
                className="ds-focus flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] px-3.5 py-2.5 text-left text-xs font-semibold text-[var(--ds-fg)] transition-colors hover:border-[var(--ds-fn-border)] hover:bg-[var(--ds-fn-wash)]"
              >
                <span className="inline-flex items-center gap-2">
                  <Sparkles className="size-3.5 text-[var(--ds-fn-text)]" aria-hidden="true" />
                  Interactive visual model
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-[10px] font-medium text-[var(--ds-fg-muted)]">
                  Expand
                  <Maximize2 className="size-3" aria-hidden="true" />
                </span>
              </button>

              {chapter.sections.map((section) => (
                <div key={section.heading} className="space-y-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--ds-fg-muted)]">
                    {section.heading}
                  </h2>
                  <p className="text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                    {section.body}
                  </p>
                  {section.code ? (
                    <div className="overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)]">
                      <pre className="ds-thin-scroll m-0 overflow-x-auto p-3 font-mono text-xs leading-relaxed">
                        <code>
                          <HighlightedBlock code={section.code} mode="ts" />
                        </code>
                      </pre>
                    </div>
                  ) : null}
                </div>
              ))}

              <div className="flex items-start gap-2 rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-sidebar)] px-3.5 py-2.5 text-xs text-[var(--ds-fg-secondary)]">
                <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-[var(--ds-warn-text)]" aria-hidden="true" />
                <div>
                  <span className="font-semibold text-[var(--ds-fg)]">Try next: </span>
                  {chapter.tryThisPrompt}
                </div>
              </div>

              <Link
                href={chapter.docsHref}
                className="ds-focus inline-flex items-center gap-1 text-xs font-medium text-[var(--ds-link)] hover:underline"
              >
                Read concept guide
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>
          </aside>

          <section
            aria-label="Tutorial code editor"
            className={`min-h-0 min-w-0 flex-col border-b border-[var(--ds-line)] bg-[var(--ds-code)] lg:flex lg:border-r lg:border-b-0 ${
              mobilePane === 'code' ? 'flex' : 'hidden'
            }`}
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2 font-mono text-[11px] text-[var(--ds-fg-muted)]">
              <div className="flex min-w-0 items-center gap-2">
                <span className="rounded border border-[var(--ds-info-border)] bg-[var(--ds-info-wash)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ds-info-text)]">
                  TS
                </span>
                <span className="truncate font-medium text-[var(--ds-fg)]">{chapter.filename}</span>
              </div>
              <span className="ds-tabular text-[10px] text-[var(--ds-fg-subtle)]">
                {chapter.request.method} {chapter.request.path}
              </span>
            </div>
            <CodeEditor value={code} onChange={handleCodeChange} onRun={() => executeCode(code)} />
            <div className="flex items-center justify-between border-t border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-1.5 font-mono text-[10px] text-[var(--ds-fg-subtle)]">
              <span>Auto-saves &amp; checks on edit</span>
              <span className="hidden sm:inline">Ctrl / Cmd + Enter</span>
            </div>
          </section>

          <section
            aria-label="Checkpoints and X-Ray inspector"
            className={`min-h-0 min-w-0 flex-col bg-[var(--ds-card)] lg:flex ${
              mobilePane === 'checks' || mobilePane === 'flight' ? 'flex' : 'hidden'
            }`}
          >
            <div className="hidden items-center border-b border-[var(--ds-line-subtle)] bg-[var(--ds-sidebar)] px-3 py-2 lg:flex">
              <SegmentedTabs
                ariaLabel="Tutorial output tabs"
                value={inspectorTab}
                onChange={setInspectorTab}
                items={[
                  { id: 'checks', label: 'Checks', badge: `${passedCount}/${checkpointStates.length}` },
                  { id: 'flight', label: 'Flight 3D' },
                  { id: 'xray', label: 'X-Ray IR' },
                  { id: 'response', label: 'Response', badge: result && result.status > 0 ? String(result.status) : undefined },
                ]}
              />
            </div>

            <div className="ds-thin-scroll min-h-0 flex-1 overflow-auto p-4">
              {inspectorTab === 'flight' ? (
                <RequestFlight3D request={chapter.request} result={result} runFlashKey={runFlashKey} compact />
              ) : inspectorTab === 'checks' ? (
                <div className="space-y-3">
                  <div
                    key={`${pulseKey}-${runFlashKey}`}
                    className={`rounded-xl border px-3.5 py-3 text-xs ${
                      !result && running
                        ? 'border-[var(--ds-info-border)] bg-[var(--ds-info-wash)] text-[var(--ds-info-text)]'
                        : allPassed
                          ? 'ds-checkpoint-pulse border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] text-[var(--ds-ok-text)]'
                          : 'ds-run-flash border-[var(--ds-line-subtle)] bg-[var(--ds-page)] text-[var(--ds-fg-secondary)]'
                    }`}
                    aria-live="polite"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="ds-tabular font-mono font-semibold">
                        {!result && running
                          ? `Running ${chapter.request.method} ${chapter.request.path}...`
                          : allPassed
                            ? `All ${checkpointStates.length} checkpoints passed!`
                            : `${passedCount} of ${checkpointStates.length} checkpoints passed`}
                      </span>
                      {allPassed && nextChapter ? (
                        <Link
                          href={`/tutorial/${nextChapter.slug}`}
                          className="ds-focus inline-flex items-center gap-1 rounded-lg bg-[var(--ds-brand-solid)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ds-on-brand)] hover:bg-[var(--ds-brand-solid-hover)]"
                        >
                          Next: {nextChapter.number}
                          <ArrowRight className="size-3" aria-hidden="true" />
                        </Link>
                      ) : result && !running ? (
                        <span className="ds-tabular font-mono text-[10px] text-[var(--ds-fg-subtle)]">
                          HTTP {result.status || 'ERR'} · {result.durationMs} ms
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {result?.compileError || result?.runtimeError ? (
                    <div className="rounded-xl border border-[var(--ds-err-border)] bg-[var(--ds-err-wash)] p-3 font-mono text-xs leading-relaxed text-[var(--ds-err-text)]">
                      {result.compileError ?? result.runtimeError}
                    </div>
                  ) : null}

                  <ul className="space-y-2">
                    {checkpointStates.map((cp) => (
                      <li
                        key={cp.id}
                        className={`rounded-xl border p-3 transition-colors ${
                          cp.passed
                            ? 'border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)]'
                            : 'border-[var(--ds-line)] bg-[var(--ds-page)]'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          {cp.passed ? (
                            <CheckCircle2 className="ds-micro-pop mt-0.5 size-4 shrink-0 text-[var(--ds-ok-text)]" aria-hidden="true" />
                          ) : (
                            <Circle className="mt-0.5 size-4 shrink-0 text-[var(--ds-fg-subtle)]" aria-hidden="true" />
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[var(--ds-fg)]">{cp.label}</div>
                            {!cp.passed && result && cp.actual && cp.expected ? (
                              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[10px]">
                                <span className="rounded border border-[var(--ds-err-border)] bg-[var(--ds-err-wash)] px-1.5 py-0.5 text-[var(--ds-err-text)]">
                                  Got: {cp.actual(result)}
                                </span>
                                <span className="rounded border border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] px-1.5 py-0.5 text-[var(--ds-ok-text)]">
                                  Expected: {cp.expected}
                                </span>
                              </div>
                            ) : null}
                            {!cp.passed ? (
                              <p className="mt-1 text-xs leading-relaxed text-[var(--ds-fg-muted)]">
                                {cp.hint}
                              </p>
                            ) : null}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>

                  {result ? (
                    <div
                      key={`preview-${runFlashKey}`}
                      className="ds-run-flash overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)]"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3 py-2 font-mono text-[11px]">
                        <span className="truncate text-[var(--ds-fg-muted)]">
                          Last run · {chapter.request.method} {chapter.request.path}
                        </span>
                        <span
                          className={`ds-tabular shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                            result.status >= 200 && result.status < 300
                              ? 'border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] text-[var(--ds-ok-text)]'
                              : 'border-[var(--ds-err-border)] bg-[var(--ds-err-wash)] text-[var(--ds-err-text)]'
                          }`}
                        >
                          {result.status || 'ERR'} · {result.durationMs} ms
                        </span>
                      </div>
                      <pre className="ds-thin-scroll m-0 max-h-40 overflow-auto p-3 font-mono text-[11px] leading-relaxed">
                        <code>
                          {formattedBody.isJson ? (
                            <HighlightedBlock code={formattedBody.text} mode="json" />
                          ) : (
                            <span className="text-[var(--ds-fg)]">
                              {formattedBody.text || (running ? 'Running...' : '(empty body)')}
                            </span>
                          )}
                        </code>
                      </pre>
                    </div>
                  ) : null}
                </div>
              ) : inspectorTab === 'xray' ? (
                <XRayPanel xray={result?.xray} previousHash={previousPlanHash} />
              ) : (
                <div key={runFlashKey} className="ds-run-flash overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)]">
                  <div className="flex items-center justify-between border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2 font-mono text-[11px] text-[var(--ds-fg-muted)]">
                    <span>
                      {chapter.request.method} {chapter.request.path}
                    </span>
                    <span className="ds-tabular">
                      {result ? `${result.status || 'ERR'} · ${result.durationMs} ms` : 'pending'}
                    </span>
                  </div>
                  <pre className="ds-thin-scroll m-0 overflow-x-auto p-3.5 font-mono text-xs leading-relaxed">
                    <code>
                      {formattedBody.isJson ? (
                        <HighlightedBlock code={formattedBody.text} mode="json" />
                      ) : (
                        <span className="text-[var(--ds-fg)]">
                          {formattedBody.text || (running ? 'Running...' : '(empty body)')}
                        </span>
                      )}
                    </code>
                  </pre>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      {showVisual ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Close interactive visual model backdrop"
            onClick={() => setShowVisual(false)}
            className="fixed inset-0 cursor-default bg-black/60 backdrop-blur-xs"
          />
          <dialog
            open
            aria-label={`${chapter.title} interactive visual model`}
            className="ds-thin-scroll relative z-10 m-0 max-h-[88vh] w-full max-w-5xl overflow-y-auto rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-0 text-[var(--ds-fg)] shadow-2xl"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-card)]/95 px-5 py-3.5 backdrop-blur-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Sparkles className="size-4 text-[var(--ds-fn-text)]" aria-hidden="true" />
                  <h2 className="truncate text-sm font-semibold text-[var(--ds-fg)]">
                    {chapter.title} · Interactive visual model
                  </h2>
                </div>
                <p className="mt-0.5 text-xs text-[var(--ds-fg-muted)]">{chapter.whyItMatters}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowVisual(false)}
                aria-label="Close interactive visual model"
                className="ds-focus inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-bg)] text-[var(--ds-fg-muted)] transition-colors hover:bg-[var(--ds-sidebar)] hover:text-[var(--ds-fg)]"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            <div className="p-4 sm:p-6">
              <ChapterVisualizer id={chapter.visualizerId} />
            </div>
          </dialog>
        </div>
      ) : null}
    </div>
  );
}
