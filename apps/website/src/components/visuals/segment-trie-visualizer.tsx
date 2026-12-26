'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type PredictChallengeConfig,
  type StageCodeLine,
  VisualStage,
  useConceptMastery,
} from './visual-stage';

type NodeId =
  | 'root'
  | 'health'
  | 'api'
  | 'assets'
  | 'chat'
  | 'users'
  | 'webhooks'
  | 'wild'
  | 'me'
  | 'id'
  | 'stripe'
  | 'posts';

interface TreeNode {
  readonly id: NodeId;
  readonly label: string;
  readonly kind: 'root' | 'static' | 'param' | 'wild';
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly parent?: NodeId;
  readonly samplePath: string;
}

const TREE_NODES: readonly TreeNode[] = [
  { id: 'root', label: '/', kind: 'root', x: 46, y: 150, w: 40, samplePath: '/' },
  { id: 'health', label: 'health', kind: 'static', x: 174, y: 52, w: 84, parent: 'root', samplePath: '/health' },
  { id: 'api', label: 'api', kind: 'static', x: 174, y: 150, w: 84, parent: 'root', samplePath: '/api/chat' },
  { id: 'assets', label: 'assets', kind: 'static', x: 174, y: 248, w: 84, parent: 'root', samplePath: '/assets/logo.svg' },
  { id: 'chat', label: 'chat', kind: 'static', x: 322, y: 72, w: 92, parent: 'api', samplePath: '/api/chat' },
  { id: 'users', label: 'users', kind: 'static', x: 322, y: 150, w: 92, parent: 'api', samplePath: '/api/users/42' },
  { id: 'webhooks', label: 'webhooks', kind: 'static', x: 322, y: 210, w: 96, parent: 'api', samplePath: '/api/webhooks/stripe' },
  { id: 'wild', label: '*', kind: 'wild', x: 322, y: 256, w: 80, parent: 'assets', samplePath: '/assets/logo.svg' },
  { id: 'me', label: 'me', kind: 'static', x: 476, y: 98, w: 92, parent: 'users', samplePath: '/api/users/me' },
  { id: 'id', label: ':id<int>', kind: 'param', x: 476, y: 158, w: 98, parent: 'users', samplePath: '/api/users/42' },
  { id: 'stripe', label: 'stripe', kind: 'static', x: 476, y: 216, w: 92, parent: 'webhooks', samplePath: '/api/webhooks/stripe' },
  { id: 'posts', label: 'posts', kind: 'static', x: 604, y: 158, w: 78, parent: 'id', samplePath: '/api/users/42/posts' },
] as const;

const NODE_MAP: Record<NodeId, TreeNode> = Object.fromEntries(
  TREE_NODES.map((n) => [n.id, n]),
) as Record<NodeId, TreeNode>;

const ROUTER_CODE: readonly StageCodeLine[] = [
  { n: 1, text: 'const api = createRouter();' },
  { n: 2, text: "api.get('/health', healthHandler);" },
  { n: 3, text: "api.get('/api/chat', chatHandler);" },
  { n: 4, text: "api.get('/api/users/me', meHandler);       // Static #1" },
  { n: 5, text: "api.get('/api/users/:id<int>', userById);  // Param  #2" },
  { n: 6, text: "api.get('/api/users/:id<int>/posts', posts);" },
  { n: 7, text: "api.get('/api/webhooks/stripe', stripeHook);" },
  { n: 8, text: "api.get('/assets/*', staticFiles);         // Wild   #3" },
] as const;

interface TrieStep {
  readonly nodeId: NodeId;
  readonly segIndex: number;
  readonly title: string;
  readonly caption: string;
  readonly statusPill: string;
  readonly statusTone: 'ok' | 'err' | 'warn' | 'bun';
  readonly linearChecked: number;
  readonly codeLines: readonly number[];
  readonly gateState?: 'pass' | 'reject';
  readonly params?: ReadonlyArray<readonly [string, string]>;
}

interface TrieScenario {
  readonly segments: readonly string[];
  readonly steps: readonly TrieStep[];
  readonly totalLinear: number;
  readonly matchedRoute: string | null;
}

const TOTAL_LINEAR_ROUTES = 24;

function buildTrieScenario(rawPath: string): TrieScenario {
  const clean = (rawPath.split('?')[0] || '/').replace(/\/+/g, '/');
  const trimmed = clean.length > 1 && clean.endsWith('/') ? clean.slice(0, -1) : clean;
  const segments = trimmed === '/' ? [] : trimmed.split('/').filter(Boolean);

  const steps: TrieStep[] = [
    {
      nodeId: 'root',
      segIndex: -1,
      title: 'Slice URL into path segments',
      caption:
        segments.length > 0
          ? `NextRush splits "${trimmed}" into ${segments.length} folder segment${segments.length > 1 ? 's' : ''}: [${segments.map((s) => `"${s}"`).join(', ')}]. It starts at root "/".`
          : 'Empty root path "/" — NextRush checks root immediately without scanning child branches.',
      statusPill: 'STEP 0 · START',
      statusTone: 'bun',
      linearChecked: 1,
      codeLines: [1],
    },
  ];

  if (segments.length === 0) {
    steps.push({
      nodeId: 'root',
      segIndex: -1,
      title: 'No root GET handler mounted',
      caption: 'This router mounts /health, /api/*, and /assets/* — so "/" returns 404 NOT_FOUND immediately.',
      statusPill: '404 NOT_FOUND',
      statusTone: 'err',
      linearChecked: TOTAL_LINEAR_ROUTES,
      codeLines: [1],
    });
    return { segments, steps, totalLinear: TOTAL_LINEAR_ROUTES, matchedRoute: null };
  }

  const [s0, s1, s2, s3] = segments;

  if (s0 === 'health' && segments.length === 1) {
    steps.push({
      nodeId: 'health',
      segIndex: 0,
      title: 'Exact static match on "health"',
      caption: 'Hop 1 jumps straight to the static "health" branch. /api and /assets are never touched.',
      statusPill: '200 MATCH · 1 HOP',
      statusTone: 'ok',
      linearChecked: 2,
      codeLines: [2],
    });
    return { segments, steps, totalLinear: 2, matchedRoute: '/health' };
  }

  if (s0 === 'assets') {
    steps.push({
      nodeId: 'assets',
      segIndex: 0,
      title: 'Enter static branch "assets"',
      caption: 'First segment "assets" matches a static child immediately — sibling branches dim out.',
      statusPill: 'HOP 1 · STATIC',
      statusTone: 'bun',
      linearChecked: 8,
      codeLines: [8],
    });
    if (segments.length >= 2) {
      const rest = segments.slice(1).join('/');
      steps.push({
        nodeId: 'wild',
        segIndex: 1,
        title: 'Wildcard "*" captures remaining path',
        caption: `No static child matched "${s1}", so Priority #3 wildcard "*" catches "${rest}" in 2 hops total.`,
        statusPill: '200 MATCH · WILDCARD',
        statusTone: 'ok',
        linearChecked: 24,
        codeLines: [8],
        params: [['*', rest]],
      });
      return { segments, steps, totalLinear: 24, matchedRoute: '/assets/*' };
    }
    steps.push({
      nodeId: 'assets',
      segIndex: 0,
      title: 'Missing filename after /assets/',
      caption: 'The wildcard route "/assets/*" expects at least one segment after "assets". Returns 404.',
      statusPill: '404 NOT_FOUND',
      statusTone: 'err',
      linearChecked: 24,
      codeLines: [8],
    });
    return { segments, steps, totalLinear: 24, matchedRoute: null };
  }

  if (s0 === 'api') {
    steps.push({
      nodeId: 'api',
      segIndex: 0,
      title: 'Enter static folder "api"',
      caption: 'Hop 1 matches "api". Notice /health and /assets dim out — NextRush skips them completely.',
      statusPill: 'HOP 1 · STATIC',
      statusTone: 'bun',
      linearChecked: 6,
      codeLines: [3, 4, 5, 6, 7],
    });

    if (s1 === 'chat' && segments.length === 2) {
      steps.push({
        nodeId: 'chat',
        segIndex: 1,
        title: 'Matched /api/chat in 2 hops',
        caption: 'Static child "chat" matched directly and runs chatHandler.',
        statusPill: '200 MATCH · 2 HOPS',
        statusTone: 'ok',
        linearChecked: 7,
        codeLines: [3],
      });
      return { segments, steps, totalLinear: 7, matchedRoute: '/api/chat' };
    }

    if (s1 === 'webhooks') {
      steps.push({
        nodeId: 'webhooks',
        segIndex: 1,
        title: 'Enter "webhooks" branch',
        caption: 'Hop 2 narrows down from "api" into "webhooks" without inspecting /users or /chat.',
        statusPill: 'HOP 2 · STATIC',
        statusTone: 'bun',
        linearChecked: 14,
        codeLines: [7],
      });
      if (s2 === 'stripe' && segments.length === 3) {
        steps.push({
          nodeId: 'stripe',
          segIndex: 2,
          title: 'Matched /api/webhooks/stripe',
          caption: 'Hop 3 reaches stripeHook — 3 tree hops instead of scanning 19 flat routes!',
          statusPill: '200 MATCH · 3 HOPS',
          statusTone: 'ok',
          linearChecked: 19,
          codeLines: [7],
        });
        return { segments, steps, totalLinear: 19, matchedRoute: '/api/webhooks/stripe' };
      }
      steps.push({
        nodeId: 'webhooks',
        segIndex: 2,
        title: `No child "${s2 ?? '(empty)'}" under webhooks`,
        caption: 'Only "stripe" exists under /api/webhooks — stops immediately with 404 NOT_FOUND.',
        statusPill: '404 NOT_FOUND',
        statusTone: 'err',
        linearChecked: 24,
        codeLines: [7],
      });
      return { segments, steps, totalLinear: 24, matchedRoute: null };
    }

    if (s1 === 'users') {
      steps.push({
        nodeId: 'users',
        segIndex: 1,
        title: 'Enter "users" — 2 competing children!',
        caption:
          'Under "users", NextRush has BOTH static "me" (Priority #1) and param ":id<int>" (Priority #2). Static is always checked first.',
        statusPill: 'HOP 2 · BRANCH',
        statusTone: 'bun',
        linearChecked: 11,
        codeLines: [4, 5, 6],
      });

      if (!s2) {
        steps.push({
          nodeId: 'users',
          segIndex: 1,
          title: 'No index handler on /api/users',
          caption: 'The router only registers /me and /:id<int> under users, so /api/users returns 404.',
          statusPill: '404 NOT_FOUND',
          statusTone: 'err',
          linearChecked: 24,
          codeLines: [4, 5],
        });
        return { segments, steps, totalLinear: 24, matchedRoute: null };
      }

      if (s2 === 'me' && segments.length === 2) {
        steps.push({
          nodeId: 'me',
          segIndex: 2,
          title: 'Static "me" beats ":id<int>"!',
          caption:
            'Because Static always has Priority #1 over Params, "me" wins cleanly — even if :id accepted strings.',
          statusPill: '200 STATIC WINS',
          statusTone: 'ok',
          linearChecked: 14,
          codeLines: [4],
        });
        return { segments, steps, totalLinear: 14, matchedRoute: '/api/users/me' };
      }

      const isInt = /^\d+$/.test(s2);
      if (!isInt) {
        steps.push({
          nodeId: 'id',
          segIndex: 2,
          title: `<int> Gate rejected "${s2}"!`,
          caption: `Static "me" did not match, so NextRush tested :id<int>. "${s2}" is not a whole number — gate slams shut and handler never runs.`,
          statusPill: '404 GATE REJECTED',
          statusTone: 'err',
          linearChecked: 24,
          codeLines: [5],
          gateState: 'reject',
        });
        return { segments, steps, totalLinear: 24, matchedRoute: null };
      }

      steps.push({
        nodeId: 'id',
        segIndex: 2,
        title: `<int> Gate passed — captured id="${s2}"`,
        caption: `"${s2}" is a valid integer! The gate opens and writes ctx.params.id = "${s2}" without regex backtracking.`,
        statusPill: segments.length === 3 ? '200 MATCH · PARAM' : 'HOP 3 · GATE PASS',
        statusTone: segments.length === 3 ? 'ok' : 'bun',
        linearChecked: 16,
        codeLines: [5],
        gateState: 'pass',
        params: [['id', s2]],
      });

      if (segments.length === 3) {
        return { segments, steps, totalLinear: 16, matchedRoute: '/api/users/:id<int>' };
      }

      if (s3 === 'posts' && segments.length === 4) {
        steps.push({
          nodeId: 'posts',
          segIndex: 3,
          title: 'Matched nested /posts in 4 hops!',
          caption: `Hop 4 hits static "posts" with ctx.params.id = "${s2}". A flat route list would have checked 21 routes!`,
          statusPill: '200 MATCH · 4 HOPS',
          statusTone: 'ok',
          linearChecked: 21,
          codeLines: [6],
          gateState: 'pass',
          params: [['id', s2]],
        });
        return { segments, steps, totalLinear: 21, matchedRoute: '/api/users/:id<int>/posts' };
      }

      steps.push({
        nodeId: 'id',
        segIndex: 3,
        title: `No child "${s3}" after :id<int>`,
        caption: 'Only "/posts" exists after /api/users/:id<int>. Returns 404 NOT_FOUND.',
        statusPill: '404 NOT_FOUND',
        statusTone: 'err',
        linearChecked: 24,
        codeLines: [6],
      });
      return { segments, steps, totalLinear: 24, matchedRoute: null };
    }

    steps.push({
      nodeId: 'api',
      segIndex: 1,
      title: `No branch "${s1 ?? ''}" under /api`,
      caption: 'Only chat, users, and webhooks exist under /api — stops immediately with 404.',
      statusPill: '404 NOT_FOUND',
      statusTone: 'err',
      linearChecked: 24,
      codeLines: [3, 4, 7],
    });
    return { segments, steps, totalLinear: 24, matchedRoute: null };
  }

  steps.push({
    nodeId: 'root',
    segIndex: 0,
    title: `Instant miss on "${s0}" (1 hop)`,
    caption: `Root has no child named "${s0}". NextRush returns 404 in 1 lookup instead of scanning all 24 routes.`,
    statusPill: '404 · 1 HOP MISS',
    statusTone: 'err',
    linearChecked: 24,
    codeLines: [1],
  });
  return { segments, steps, totalLinear: 24, matchedRoute: null };
}

const PRESETS = [
  { path: '/api/users/42/posts', tag: 'Deep + <int>' },
  { path: '/api/users/me', tag: 'Static wins' },
  { path: '/api/users/abc', tag: 'Gate reject' },
  { path: '/assets/logo.svg', tag: 'Wildcard *' },
  { path: '/billing/invoice', tag: '1-hop 404' },
] as const;

export function SegmentTrieVisualizer({
  solved: solvedProp,
  onSolved: onSolvedProp,
}: {
  readonly solved?: boolean;
  readonly onSolved?: () => void;
}) {
  const mastery = useConceptMastery();
  const solved = solvedProp ?? mastery.mastered.includes('trie');
  const onSolved = useCallback(() => {
    if (onSolvedProp) onSolvedProp();
    else mastery.unlock('trie');
  }, [onSolvedProp, mastery]);

  const [pathInput, setPathInput] = useState('/api/users/42/posts');
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);

  const scenario = useMemo(() => buildTrieScenario(pathInput), [pathInput]);
  const safeIdx = Math.min(stepIdx, scenario.steps.length - 1);
  const currentStep = scenario.steps[safeIdx] ?? scenario.steps[0];
  const visitedNodes = useMemo(
    () => new Set(scenario.steps.slice(0, safeIdx + 1).map((s) => s.nodeId)),
    [scenario.steps, safeIdx],
  );

  const activeNode = NODE_MAP[currentStep.nodeId];
  const isFinalError = currentStep.statusTone === 'err';
  const isFinalSuccess = currentStep.statusTone === 'ok';
  const orbColor = isFinalError
    ? 'var(--ds-err)'
    : isFinalSuccess
      ? 'var(--ds-ok)'
      : 'var(--ds-fn)';

  useEffect(() => {
    if (!playing) return;
    const ms = Math.round(1150 / speed);
    const id = window.setInterval(() => {
      setStepIdx((prev) => {
        if (prev >= scenario.steps.length - 1) {
          setPlaying(false);
          onSolved();
          return prev;
        }
        return prev + 1;
      });
    }, ms);
    return () => window.clearInterval(id);
  }, [playing, speed, scenario.steps.length, onSolved]);

  const selectPath = useCallback((nextPath: string, autoPlay: boolean) => {
    setPathInput(nextPath);
    setStepIdx(0);
    if (autoPlay && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setPlaying(true);
    } else {
      setPlaying(false);
    }
  }, []);

  const togglePlay = () => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStepIdx((prev) => (prev + 1) % scenario.steps.length);
      return;
    }
    if (safeIdx >= scenario.steps.length - 1) setStepIdx(0);
    setPlaying((p) => !p);
  };

  const predictConfig: PredictChallengeConfig = useMemo(
    () => ({
      prompt:
        'Both /api/users/me and /api/users/:id<int> are registered. Which branch runs for GET /api/users/me?',
      options: [
        {
          id: 'static',
          label: 'Static /api/users/me (Priority #1)',
          feedback:
            'Exact static folders always beat :param and * wildcards — watch the orb jump straight into "me".',
        },
        {
          id: 'param',
          label: 'Param /api/users/:id<int> (captures "me")',
          feedback:
            'Two reasons it does not: Static always has higher priority than :param, AND <int> only accepts digits.',
        },
        {
          id: 'order',
          label: 'Whichever line was registered first',
          feedback:
            'Unlike flat Express arrays, NextRush uses a Segment Trie where Static > Param > Wildcard regardless of order.',
        },
      ],
      correctId: 'static',
      onRevealProof: () => selectPath('/api/users/me', true),
    }),
    [selectPath],
  );

  return (
    <VisualStage
      analogy='Think of a Segment Trie like nested folders — instead of scanning a giant flat list of routes, NextRush opens one folder per "/" in the URL.'
      trackLabel="ƒ Functional · Router"
      trackTone="fn"
      stepIndex={safeIdx}
      totalSteps={scenario.steps.length}
      stepTitle={currentStep.title}
      stepCaption={currentStep.caption}
      statusPill={currentStep.statusPill}
      statusTone={currentStep.statusTone}
      playing={playing}
      speed={speed}
      onPrev={() => {
        setPlaying(false);
        setStepIdx(Math.max(0, safeIdx - 1));
      }}
      onNext={() => {
        setPlaying(false);
        const next = Math.min(scenario.steps.length - 1, safeIdx + 1);
        setStepIdx(next);
        if (next === scenario.steps.length - 1) onSolved();
      }}
      onTogglePlay={togglePlay}
      onReset={() => {
        setPlaying(false);
        setStepIdx(0);
      }}
      onSelectStep={(idx) => {
        setPlaying(false);
        setStepIdx(idx);
      }}
      onSpeedChange={setSpeed}
      codeFile="src/routes/api.ts"
      codeLines={ROUTER_CODE}
      activeCodeLines={currentStep.codeLines}
      predict={predictConfig}
      solved={solved}
      onSolved={onSolved}
      controls={
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex min-w-[200px] flex-1 items-center gap-2 rounded-lg border border-[var(--ds-line-interactive)] bg-[var(--ds-code)] px-3 py-2 font-mono text-xs">
            <span className="font-bold text-[var(--ds-info-text)]">GET</span>
            <input
              type="text"
              maxLength={80}
              value={pathInput}
              onChange={(e) => selectPath(e.target.value, false)}
              aria-label="Test URL path in animated segment trie"
              className="ds-focus w-full bg-transparent text-[var(--ds-fg)] outline-none"
            />
          </label>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((preset) => {
              const active = pathInput === preset.path;
              return (
                <button
                  key={preset.path}
                  type="button"
                  onClick={() => selectPath(preset.path, true)}
                  className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 font-mono text-[11px] transition-colors"
                  style={{
                    borderColor: active ? 'var(--ds-fn-border)' : 'var(--ds-line)',
                    backgroundColor: active ? 'var(--ds-fn-wash)' : 'var(--ds-page)',
                    color: active ? 'var(--ds-fn-text)' : 'var(--ds-fg-secondary)',
                  }}
                >
                  <span>{preset.path}</span>
                  <span className="hidden rounded bg-[var(--ds-card)] px-1 text-[9.5px] text-[var(--ds-fg-subtle)] sm:inline">
                    {preset.tag}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      }
      inspectorExtra={
        <div className="space-y-2.5">
          {currentStep.params && currentStep.params.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {currentStep.params.map(([k, v]) => (
                <span
                  key={k}
                  className="rounded-md border border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--ds-fn-text)]"
                >
                  ctx.params.{k} = &quot;{v}&quot;
                </span>
              ))}
            </div>
          ) : null}

          <div className="rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] p-2.5 font-mono text-[11px]">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-semibold text-[var(--ds-bun-text)]">Trie Hops: {safeIdx}</span>
              <span className="text-[var(--ds-fg-muted)]">
                Linear Scan: {currentStep.linearChecked}/{TOTAL_LINEAR_ROUTES} routes
              </span>
            </div>
            <div className="grid grid-cols-12 gap-1" aria-hidden="true">
              {Array.from({ length: TOTAL_LINEAR_ROUTES }, (_, i) => {
                const checked = i < currentStep.linearChecked;
                const isHit = isFinalSuccess && i === currentStep.linearChecked - 1;
                return (
                  <span
                    key={`lin-${i}`}
                    className="h-2 rounded-sm transition-colors duration-200"
                    style={{
                      backgroundColor: isHit
                        ? 'var(--ds-ok)'
                        : checked
                          ? 'var(--ds-line-interactive)'
                          : 'var(--ds-line-subtle)',
                    }}
                  />
                );
              })}
            </div>
          </div>
        </div>
      }
      canvas={
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                URL Tokens:
              </span>
              {scenario.segments.length === 0 ? (
                <span className="rounded bg-[var(--ds-page)] px-2 py-0.5 text-[var(--ds-fg-muted)]">/</span>
              ) : (
                scenario.segments.map((seg, i) => {
                  const isCurrent = i === currentStep.segIndex;
                  const isDone = i < currentStep.segIndex;
                  return (
                    <span
                      key={`${seg}-${i}`}
                      className="rounded-md border px-2 py-0.5 font-semibold transition-all duration-200"
                      style={{
                        borderColor: isCurrent
                          ? orbColor
                          : isDone
                            ? 'var(--ds-bun-border)'
                            : 'var(--ds-line)',
                        backgroundColor: isCurrent
                          ? isFinalError
                            ? 'var(--ds-err-wash)'
                            : 'var(--ds-fn-wash)'
                          : isDone
                            ? 'var(--ds-bun-wash)'
                            : 'var(--ds-page)',
                        color: isCurrent
                          ? isFinalError
                            ? 'var(--ds-err-text)'
                            : 'var(--ds-fn-text)'
                          : isDone
                            ? 'var(--ds-bun-text)'
                            : 'var(--ds-fg-muted)',
                      }}
                    >
                      /{seg}
                    </span>
                  );
                })
              )}
            </div>
            <span className="font-mono text-[10px] text-[var(--ds-fg-subtle)]">
              Click any node to route · STATIC #1 → :param #2 → * #3
            </span>
          </div>

          <div className="w-full overflow-hidden rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-2">
            <svg
              viewBox="0 0 660 295"
              className="block h-auto w-full"
              role="img"
              aria-label={`Animated Segment Trie tree currently at node ${activeNode.label}`}
            >
              {TREE_NODES.map((node) => {
                if (!node.parent) return null;
                const parent = NODE_MAP[node.parent];
                const edgeVisited = visitedNodes.has(node.id) && visitedNodes.has(parent.id);
                const startX = parent.x + parent.w / 2;
                const endX = node.x - node.w / 2;
                const midX = (startX + endX) / 2;
                const isRejectEdge = edgeVisited && isFinalError && node.id === activeNode.id;
                return (
                  <path
                    key={`edge-${parent.id}-${node.id}`}
                    d={`M ${startX} ${parent.y} C ${midX} ${parent.y}, ${midX} ${node.y}, ${endX} ${node.y}`}
                    fill="none"
                    stroke={
                      isRejectEdge
                        ? 'var(--ds-err)'
                        : edgeVisited
                          ? isFinalSuccess
                            ? 'var(--ds-ok)'
                            : 'var(--ds-bun)'
                          : 'var(--ds-line-strong)'
                    }
                    strokeWidth={edgeVisited ? 2.6 : 1.3}
                    strokeDasharray={node.kind === 'wild' ? '4 3' : undefined}
                    opacity={safeIdx === 0 || edgeVisited ? 1 : 0.28}
                    className="transition-all duration-300"
                  />
                );
              })}

              {TREE_NODES.map((node) => {
                const isVisited = visitedNodes.has(node.id);
                const isCurrent = node.id === activeNode.id;
                const dimmed = safeIdx > 0 && !isVisited;
                const isGateRejected = node.id === 'id' && currentStep.gateState === 'reject';
                const isGatePassed = node.id === 'id' && currentStep.gateState === 'pass';

                const fill =
                  isGateRejected || (isCurrent && isFinalError)
                    ? 'var(--ds-err-wash)'
                    : isCurrent && isFinalSuccess
                      ? 'var(--ds-ok-wash)'
                      : isCurrent
                        ? 'var(--ds-fn-wash)'
                        : isVisited
                          ? 'var(--ds-bun-wash)'
                          : 'var(--ds-card)';

                const stroke =
                  isGateRejected || (isCurrent && isFinalError)
                    ? 'var(--ds-err)'
                    : isCurrent && isFinalSuccess
                      ? 'var(--ds-ok)'
                      : isCurrent
                        ? 'var(--ds-fn)'
                        : isVisited
                          ? 'var(--ds-bun)'
                          : 'var(--ds-line-strong)';

                const textFill =
                  isGateRejected || (isCurrent && isFinalError)
                    ? 'var(--ds-err-text)'
                    : isCurrent && isFinalSuccess
                      ? 'var(--ds-ok-text)'
                      : isCurrent
                        ? 'var(--ds-fn-text)'
                        : isVisited
                          ? 'var(--ds-bun-text)'
                          : 'var(--ds-fg)';

                return (
                  <g
                    key={node.id}
                    opacity={dimmed ? 0.34 : 1}
                    onClick={() => selectPath(node.samplePath, true)}
                    className="cursor-pointer transition-opacity duration-300"
                  >
                    <rect
                      x={node.x - node.w / 2}
                      y={node.y - 16}
                      width={node.w}
                      height={32}
                      rx={8}
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={isCurrent ? 2.2 : 1.3}
                    />
                    <text
                      x={node.x}
                      y={node.y + 4}
                      textAnchor="middle"
                      fill={textFill}
                      fontSize={12}
                      fontWeight={isCurrent ? 700 : 600}
                      fontFamily="var(--ds-font-mono)"
                    >
                      {node.label}
                    </text>

                    {node.id === 'me' ? (
                      <text
                        x={node.x}
                        y={node.y - 21}
                        textAnchor="middle"
                        fill="var(--ds-fg-subtle)"
                        fontSize={9}
                        fontFamily="var(--ds-font-mono)"
                      >
                        STATIC #1
                      </text>
                    ) : null}

                    {node.id === 'id' ? (
                      <text
                        x={node.x}
                        y={node.y + 28}
                        textAnchor="middle"
                        fill={
                          isGateRejected
                            ? 'var(--ds-err-text)'
                            : isGatePassed
                              ? 'var(--ds-ok-text)'
                              : 'var(--ds-fg-subtle)'
                        }
                        fontSize={9.5}
                        fontWeight={isGateRejected || isGatePassed ? 700 : 500}
                        fontFamily="var(--ds-font-mono)"
                      >
                        {isGateRejected
                          ? 'GATE CLOSED (NOT INT)'
                          : isGatePassed
                            ? 'GATE OPEN (INT OK)'
                            : 'PARAM GATE #2'}
                      </text>
                    ) : null}
                  </g>
                );
              })}

              <g
                style={{
                  transform: `translate(${activeNode.x}px, ${activeNode.y - 22}px)`,
                  transition: 'transform 340ms cubic-bezier(0.32, 1.28, 0.54, 1)',
                }}
              >
                <circle cx={0} cy={0} r={10} fill={orbColor} opacity={0.24} />
                <circle
                  cx={0}
                  cy={0}
                  r={5}
                  fill="var(--ds-card)"
                  stroke={orbColor}
                  strokeWidth={2.2}
                />
              </g>
            </svg>
          </div>
        </div>
      }
    />
  );
}
