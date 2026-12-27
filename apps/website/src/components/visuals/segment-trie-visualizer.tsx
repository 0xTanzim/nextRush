'use client';

import { type KeyboardEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { LookupTraceCompare, type RouteScanRow } from './lookup-trace-compare';
import { type StageCodeLine, type TraceTelemetryField, VisualStage } from './visual-stage';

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
  readonly priorityTag?: string;
}

interface GhostMissSpec {
  readonly parentId: NodeId;
  readonly missingSegment: string;
  readonly hopNumber: number;
  readonly targetX: number;
  readonly targetY: number;
}

const TREE_NODES: readonly TreeNode[] = [
  { id: 'root', label: '/', kind: 'root', x: 46, y: 162, w: 46, samplePath: '/' },
  { id: 'health', label: 'health', kind: 'static', x: 184, y: 50, w: 96, parent: 'root', samplePath: '/health' },
  { id: 'api', label: 'api', kind: 'static', x: 184, y: 162, w: 96, parent: 'root', samplePath: '/api/chat' },
  { id: 'assets', label: 'assets', kind: 'static', x: 184, y: 266, w: 96, parent: 'root', samplePath: '/assets/logo.svg' },
  { id: 'chat', label: 'chat', kind: 'static', x: 356, y: 70, w: 100, parent: 'api', samplePath: '/api/chat' },
  { id: 'users', label: 'users', kind: 'static', x: 356, y: 162, w: 100, parent: 'api', samplePath: '/api/users/42' },
  { id: 'webhooks', label: 'webhooks', kind: 'static', x: 356, y: 230, w: 108, parent: 'api', samplePath: '/api/webhooks/stripe' },
  { id: 'wild', label: '*', kind: 'wild', x: 356, y: 298, w: 88, parent: 'assets', samplePath: '/assets/logo.svg', priorityTag: '#3 wild' },
  { id: 'me', label: 'me', kind: 'static', x: 534, y: 98, w: 104, parent: 'users', samplePath: '/api/users/me', priorityTag: '#1 static' },
  { id: 'id', label: ':id<int>', kind: 'param', x: 534, y: 174, w: 118, parent: 'users', samplePath: '/api/users/42', priorityTag: '#2 param' },
  { id: 'stripe', label: 'stripe', kind: 'static', x: 534, y: 244, w: 104, parent: 'webhooks', samplePath: '/api/webhooks/stripe' },
  { id: 'posts', label: 'posts', kind: 'static', x: 690, y: 174, w: 92, parent: 'id', samplePath: '/api/users/42/posts' },
] as const;

const NODE_MAP: Record<NodeId, TreeNode> = Object.fromEntries(
  TREE_NODES.map((n) => [n.id, n]),
) as Record<NodeId, TreeNode>;

const GHOST_SLOTS: Record<Exclude<NodeId, 'wild'>, { readonly x: number; readonly y: number }> = {
  root: { x: 184, y: 356 },
  api: { x: 356, y: 368 },
  assets: { x: 356, y: 368 },
  health: { x: 534, y: 34 },
  chat: { x: 534, y: 34 },
  users: { x: 534, y: 320 },
  webhooks: { x: 534, y: 320 },
  me: { x: 710, y: 98 },
  id: { x: 710, y: 248 },
  stripe: { x: 710, y: 248 },
  posts: { x: 818, y: 174 },
};

const MOUNTED_ROUTES = [
  { line: 2, pattern: '/health', handler: 'healthHandler', sample: '/health' },
  { line: 3, pattern: '/api/chat', handler: 'chatHandler', sample: '/api/chat' },
  { line: 4, pattern: '/api/users/me', handler: 'meHandler', sample: '/api/users/me' },
  { line: 5, pattern: '/api/users/:id<int>', handler: 'userById', sample: '/api/users/42' },
  { line: 6, pattern: '/api/users/:id<int>/posts', handler: 'userPosts', sample: '/api/users/42/posts' },
  { line: 7, pattern: '/api/webhooks/stripe', handler: 'stripeHook', sample: '/api/webhooks/stripe' },
  { line: 8, pattern: '/assets/*', handler: 'staticFiles', sample: '/assets/logo.svg' },
] as const;

const ROUTER_CODE: readonly StageCodeLine[] = [
  { n: 1, text: 'const api = createRouter();' },
  { n: 2, text: "api.get('/health', healthHandler);", clickable: true },
  { n: 3, text: "api.get('/api/chat', chatHandler);", clickable: true },
  { n: 4, text: "api.get('/api/users/me', meHandler);", clickable: true },
  { n: 5, text: "api.get('/api/users/:id<int>', userById);", clickable: true },
  { n: 6, text: "api.get('/api/users/:id<int>/posts', userPosts);", clickable: true },
  { n: 7, text: "api.get('/api/webhooks/stripe', stripeHook);", clickable: true },
  { n: 8, text: "api.get('/assets/*', staticFiles);", clickable: true },
] as const;

function buildScanRows(matchedLine: number | null, rejectedLine?: number): readonly RouteScanRow[] {
  return MOUNTED_ROUTES.map((r) => {
    if (matchedLine !== null) {
      if (r.line === matchedLine) return { ...r, status: 'matched' };
      if (r.line < matchedLine) return { ...r, status: 'checked' };
      return { ...r, status: 'skipped' };
    }
    if (rejectedLine !== undefined && r.line === rejectedLine) {
      return { ...r, status: 'rejected' };
    }
    return { ...r, status: 'checked' };
  });
}

function flatScanCount(rows: readonly RouteScanRow[]): number {
  return rows.filter((r) => r.status !== 'skipped').length;
}

interface TrieStep {
  readonly nodeId: NodeId;
  readonly segIndex: number;
  readonly wildcardTail?: boolean;
  readonly hopNumber: number;
  readonly title: string;
  readonly caption: string;
  readonly statusPill: string;
  readonly statusTone: 'ok' | 'err' | 'warn' | 'bun';
  readonly telemetry: readonly TraceTelemetryField[];
  readonly routeScan: readonly RouteScanRow[];
  readonly codeLines: readonly number[];
  readonly gateState?: 'pass' | 'reject';
  readonly gateInput?: string;
  readonly staticCheckedMiss?: boolean;
  readonly ghostMiss?: GhostMissSpec;
}

interface TrieScenario {
  readonly segments: readonly string[];
  readonly steps: readonly TrieStep[];
  readonly matchedRoute: string | null;
}

function makeGhost(
  parentId: Exclude<NodeId, 'wild'>,
  missingSegment: string,
  hopNumber: number,
): GhostMissSpec {
  const slot = GHOST_SLOTS[parentId];
  return {
    parentId,
    missingSegment,
    hopNumber,
    targetX: slot.x,
    targetY: slot.y,
  };
}

function buildTrieScenario(rawPath: string): TrieScenario {
  const withoutQueryOrHash = rawPath.split(/[?#]/)[0].trim();
  const clean = (withoutQueryOrHash || '/').replace(/\/+/g, '/');
  const trimmed = clean.length > 1 && clean.endsWith('/') ? clean.slice(0, -1) : clean;
  const segments = trimmed === '/' ? [] : trimmed.split('/').filter(Boolean);

  const steps: TrieStep[] = [
    {
      nodeId: 'root',
      segIndex: -1,
      hopNumber: 0,
      title: 'Split URL on "/"',
      caption:
        segments.length > 0
          ? `Lookup starts at "/" with ${segments.length} path segment${segments.length === 1 ? '' : 's'}.`
          : 'Lookup starts at root "/" with zero child segments.',
      statusPill: 'START',
      statusTone: 'bun',
      telemetry: [
        { label: 'Input', value: trimmed },
        { label: 'Segments', value: `${segments.length}` },
        { label: 'Params', value: 'none' },
        { label: 'Handler', value: 'pending' },
      ],
      routeScan: MOUNTED_ROUTES.map((r) => ({ ...r, status: 'skipped' })),
      codeLines: [1],
    },
  ];

  if (segments.length === 0) {
    steps.push({
      nodeId: 'root',
      segIndex: -1,
      hopNumber: 1,
      title: 'No GET handler mounted on "/"',
      caption: 'Root has child routes only. Lookup exits with 404.',
      statusPill: '404 MISS',
      statusTone: 'err',
      telemetry: [
        { label: 'Branch', value: '/' },
        { label: 'Rule', value: 'No root handler', tone: 'err' },
        { label: 'Params', value: 'none' },
        { label: 'Handler', value: 'not invoked', tone: 'err' },
      ],
      routeScan: buildScanRows(null),
      codeLines: [1],
      ghostMiss: makeGhost('root', '(index)', 1),
    });
    return { segments, steps, matchedRoute: null };
  }

  const [s0, s1, s2, s3] = segments;

  if (s0 === 'health') {
    if (segments.length === 1) {
      steps.push({
        nodeId: 'health',
        segIndex: 0,
        hopNumber: 1,
        title: 'Matched /health in 1 lookup',
        caption: 'Static child "health" matched directly off "/".',
        statusPill: '200 MATCH',
        statusTone: 'ok',
        telemetry: [
          { label: 'Branch', value: '/health', tone: 'ok' },
          { label: 'Priority', value: '#1 static' },
          { label: 'Params', value: 'none' },
          { label: 'Handler', value: 'healthHandler', tone: 'ok' },
        ],
        routeScan: buildScanRows(2),
        codeLines: [2],
      });
      return { segments, steps, matchedRoute: '/health' };
    }
    steps.push({
      nodeId: 'health',
      segIndex: 0,
      hopNumber: 1,
      title: 'Entered static leaf "health"',
      caption: 'Hop 1 matched "health". Checking for nested segment.',
      statusPill: 'HOP 1',
      statusTone: 'bun',
      telemetry: [
        { label: 'Branch', value: '/health' },
        { label: 'Priority', value: '#1 static' },
        { label: 'Params', value: 'none' },
        { label: 'Handler', value: 'pending' },
      ],
      routeScan: MOUNTED_ROUTES.map((r) => ({ ...r, status: r.line === 2 ? 'checked' : 'skipped' })),
      codeLines: [2],
    });
    steps.push({
      nodeId: 'health',
      segIndex: 1,
      hopNumber: 2,
      title: `No child "${s1}" under /health`,
      caption: 'Static route /health has no sub-routes. Exits with 404.',
      statusPill: '404 MISS',
      statusTone: 'err',
      telemetry: [
        { label: 'Parent', value: '/health' },
        { label: 'Missing', value: `/${s1}`, tone: 'err' },
        { label: 'Params', value: 'none' },
        { label: 'Handler', value: 'not invoked', tone: 'err' },
      ],
      routeScan: buildScanRows(null),
      codeLines: [2],
      ghostMiss: makeGhost('health', s1, 2),
    });
    return { segments, steps, matchedRoute: null };
  }

  if (s0 === 'assets') {
    steps.push({
      nodeId: 'assets',
      segIndex: 0,
      hopNumber: 1,
      title: 'Entered static branch "assets"',
      caption: 'Matched "assets" at depth 1. Sibling branches stay untouched.',
      statusPill: 'HOP 1',
      statusTone: 'bun',
      telemetry: [
        { label: 'Branch', value: '/assets' },
        { label: 'Priority', value: '#1 static' },
        { label: 'Params', value: 'none' },
        { label: 'Handler', value: 'pending' },
      ],
      routeScan: MOUNTED_ROUTES.map((r) => ({ ...r, status: r.line === 8 ? 'checked' : 'skipped' })),
      codeLines: [8],
    });
    if (segments.length >= 2) {
      const rest = segments.slice(1).join('/');
      steps.push({
        nodeId: 'wild',
        segIndex: 1,
        wildcardTail: true,
        hopNumber: 2,
        title: 'Wildcard "*" captured remaining path',
        caption: `Priority #3 wildcard captured "${rest}" in 2 lookups.`,
        statusPill: '200 WILDCARD',
        statusTone: 'ok',
        telemetry: [
          { label: 'Branch', value: '/assets/*', tone: 'ok' },
          { label: 'Priority', value: '#3 wildcard' },
          { label: 'ctx.params.*', value: `"${rest}"`, tone: 'fn' },
          { label: 'Handler', value: 'staticFiles', tone: 'ok' },
        ],
        routeScan: buildScanRows(8),
        codeLines: [8],
      });
      return { segments, steps, matchedRoute: '/assets/*' };
    }
    steps.push({
      nodeId: 'assets',
      segIndex: 0,
      hopNumber: 2,
      title: 'Missing file segment after /assets',
      caption: 'Route /assets/* requires at least one trailing segment.',
      statusPill: '404 MISS',
      statusTone: 'err',
      telemetry: [
        { label: 'Parent', value: '/assets' },
        { label: 'Missing', value: '<file>', tone: 'err' },
        { label: 'Params', value: 'none' },
        { label: 'Handler', value: 'not invoked', tone: 'err' },
      ],
      routeScan: buildScanRows(null),
      codeLines: [8],
      ghostMiss: makeGhost('assets', '<file>', 2),
    });
    return { segments, steps, matchedRoute: null };
  }

  if (s0 === 'api') {
    steps.push({
      nodeId: 'api',
      segIndex: 0,
      hopNumber: 1,
      title: 'Entered static branch "api"',
      caption: 'Hop 1 matched "api". /health and /assets are never checked.',
      statusPill: 'HOP 1',
      statusTone: 'bun',
      telemetry: [
        { label: 'Branch', value: '/api' },
        { label: 'Priority', value: '#1 static' },
        { label: 'Params', value: 'none' },
        { label: 'Handler', value: 'pending' },
      ],
      routeScan: MOUNTED_ROUTES.map((r) => ({
        ...r,
        status: r.line >= 3 && r.line <= 7 ? 'checked' : 'skipped',
      })),
      codeLines: [3, 4, 5, 6, 7],
    });

    if (s1 === 'chat') {
      if (segments.length === 2) {
        steps.push({
          nodeId: 'chat',
          segIndex: 1,
          hopNumber: 2,
          title: 'Matched /api/chat in 2 lookups',
          caption: 'Static child "chat" matched directly under /api.',
          statusPill: '200 MATCH',
          statusTone: 'ok',
          telemetry: [
            { label: 'Branch', value: '/api/chat', tone: 'ok' },
            { label: 'Priority', value: '#1 static' },
            { label: 'Params', value: 'none' },
            { label: 'Handler', value: 'chatHandler', tone: 'ok' },
          ],
          routeScan: buildScanRows(3),
          codeLines: [3],
        });
        return { segments, steps, matchedRoute: '/api/chat' };
      }
      steps.push({
        nodeId: 'chat',
        segIndex: 1,
        hopNumber: 2,
        title: 'Entered static leaf "chat"',
        caption: 'Hop 2 matched "chat" under /api. Checking remaining segment.',
        statusPill: 'HOP 2',
        statusTone: 'bun',
        telemetry: [
          { label: 'Branch', value: '/api/chat' },
          { label: 'Priority', value: '#1 static' },
          { label: 'Params', value: 'none' },
          { label: 'Handler', value: 'pending' },
        ],
        routeScan: MOUNTED_ROUTES.map((r) => ({ ...r, status: r.line === 3 ? 'checked' : 'skipped' })),
        codeLines: [3],
      });
      steps.push({
        nodeId: 'chat',
        segIndex: 2,
        hopNumber: 3,
        title: `No child "${s2}" under /api/chat`,
        caption: 'Static route /api/chat has no child segments.',
        statusPill: '404 MISS',
        statusTone: 'err',
        telemetry: [
          { label: 'Parent', value: '/api/chat' },
          { label: 'Missing', value: `/${s2}`, tone: 'err' },
          { label: 'Params', value: 'none' },
          { label: 'Handler', value: 'not invoked', tone: 'err' },
        ],
        routeScan: buildScanRows(null),
        codeLines: [3],
        ghostMiss: makeGhost('chat', s2, 3),
      });
      return { segments, steps, matchedRoute: null };
    }

    if (s1 === 'webhooks') {
      steps.push({
        nodeId: 'webhooks',
        segIndex: 1,
        hopNumber: 2,
        title: 'Entered static branch "webhooks"',
        caption: 'Hop 2 entered /api/webhooks. /chat and /users stay untouched.',
        statusPill: 'HOP 2',
        statusTone: 'bun',
        telemetry: [
          { label: 'Branch', value: '/api/webhooks' },
          { label: 'Priority', value: '#1 static' },
          { label: 'Params', value: 'none' },
          { label: 'Handler', value: 'pending' },
        ],
        routeScan: MOUNTED_ROUTES.map((r) => ({ ...r, status: r.line === 7 ? 'checked' : 'skipped' })),
        codeLines: [7],
      });
      if (s2 === 'stripe') {
        if (segments.length === 3) {
          steps.push({
            nodeId: 'stripe',
            segIndex: 2,
            hopNumber: 3,
            title: 'Matched /api/webhooks/stripe',
            caption: 'Hop 3 reached stripeHook directly in 3 lookups.',
            statusPill: '200 MATCH',
            statusTone: 'ok',
            telemetry: [
              { label: 'Branch', value: '/api/webhooks/stripe', tone: 'ok' },
              { label: 'Priority', value: '#1 static' },
              { label: 'Params', value: 'none' },
              { label: 'Handler', value: 'stripeHook', tone: 'ok' },
            ],
            routeScan: buildScanRows(7),
            codeLines: [7],
          });
          return { segments, steps, matchedRoute: '/api/webhooks/stripe' };
        }
        steps.push({
          nodeId: 'stripe',
          segIndex: 2,
          hopNumber: 3,
          title: 'Entered static leaf "stripe"',
          caption: 'Hop 3 matched "stripe" under /api/webhooks. Checking extra segment.',
          statusPill: 'HOP 3',
          statusTone: 'bun',
          telemetry: [
            { label: 'Branch', value: '/api/webhooks/stripe' },
            { label: 'Priority', value: '#1 static' },
            { label: 'Params', value: 'none' },
            { label: 'Handler', value: 'pending' },
          ],
          routeScan: MOUNTED_ROUTES.map((r) => ({ ...r, status: r.line === 7 ? 'checked' : 'skipped' })),
          codeLines: [7],
        });
        steps.push({
          nodeId: 'stripe',
          segIndex: 3,
          hopNumber: 4,
          title: `No child "${s3}" under /api/webhooks/stripe`,
          caption: 'Static route /api/webhooks/stripe has no child segments.',
          statusPill: '404 MISS',
          statusTone: 'err',
          telemetry: [
            { label: 'Parent', value: '/api/webhooks/stripe' },
            { label: 'Missing', value: `/${s3}`, tone: 'err' },
            { label: 'Params', value: 'none' },
            { label: 'Handler', value: 'not invoked', tone: 'err' },
          ],
          routeScan: buildScanRows(null),
          codeLines: [7],
          ghostMiss: makeGhost('stripe', s3, 4),
        });
        return { segments, steps, matchedRoute: null };
      }
      const missing = s2 ?? '(index)';
      steps.push({
        nodeId: 'webhooks',
        segIndex: 2,
        hopNumber: 3,
        title: `No child "${missing}" under /api/webhooks`,
        caption: 'Only static child "stripe" exists under /api/webhooks.',
        statusPill: '404 MISS',
        statusTone: 'err',
        telemetry: [
          { label: 'Parent', value: '/api/webhooks' },
          { label: 'Missing', value: `/${missing}`, tone: 'err' },
          { label: 'Params', value: 'none' },
          { label: 'Handler', value: 'not invoked', tone: 'err' },
        ],
        routeScan: buildScanRows(null),
        codeLines: [7],
        ghostMiss: makeGhost('webhooks', missing, 3),
      });
      return { segments, steps, matchedRoute: null };
    }

    if (s1 === 'users') {
      steps.push({
        nodeId: 'users',
        segIndex: 1,
        hopNumber: 2,
        title: 'Entered "users" branch point',
        caption: 'Checks static child "me" (#1) before parameter ":id<int>" (#2).',
        statusPill: 'HOP 2',
        statusTone: 'bun',
        telemetry: [
          { label: 'Branch', value: '/api/users' },
          { label: 'Children', value: 'me (#1), :id (#2)' },
          { label: 'Params', value: 'none' },
          { label: 'Handler', value: 'pending' },
        ],
        routeScan: MOUNTED_ROUTES.map((r) => ({
          ...r,
          status: r.line >= 4 && r.line <= 6 ? 'checked' : 'skipped',
        })),
        codeLines: [4, 5, 6],
      });

      if (!s2) {
        steps.push({
          nodeId: 'users',
          segIndex: 1,
          hopNumber: 3,
          title: 'No index handler on /api/users',
          caption: 'Only /me and /:id<int> are mounted under /api/users.',
          statusPill: '404 MISS',
          statusTone: 'err',
          telemetry: [
            { label: 'Parent', value: '/api/users' },
            { label: 'Missing', value: '(index)', tone: 'err' },
            { label: 'Params', value: 'none' },
            { label: 'Handler', value: 'not invoked', tone: 'err' },
          ],
          routeScan: buildScanRows(null),
          codeLines: [4, 5],
          ghostMiss: makeGhost('users', '(index)', 3),
        });
        return { segments, steps, matchedRoute: null };
      }

      if (s2 === 'me' && segments.length === 3) {
        steps.push({
          nodeId: 'me',
          segIndex: 2,
          hopNumber: 3,
          title: 'Static "me" matched before ":id<int>"',
          caption: 'Static routes (#1) always execute before parameter branches (#2).',
          statusPill: '200 STATIC WINS',
          statusTone: 'ok',
          telemetry: [
            { label: 'Branch', value: '/api/users/me', tone: 'ok' },
            { label: 'Priority', value: '#1 static > #2 param', tone: 'bun' },
            { label: 'Params', value: 'none' },
            { label: 'Handler', value: 'meHandler (line 4)', tone: 'ok' },
          ],
          routeScan: buildScanRows(4),
          codeLines: [4],
        });
        return { segments, steps, matchedRoute: '/api/users/me' };
      }

      if (s2 === 'me' && segments.length > 3) {
        steps.push({
          nodeId: 'me',
          segIndex: 2,
          hopNumber: 3,
          title: 'Entered static leaf "me"',
          caption: 'Hop 3 matched static "me" before ":id<int>". Checking extra segment.',
          statusPill: 'HOP 3',
          statusTone: 'bun',
          telemetry: [
            { label: 'Branch', value: '/api/users/me' },
            { label: 'Priority', value: '#1 static > #2 param', tone: 'bun' },
            { label: 'Params', value: 'none' },
            { label: 'Handler', value: 'pending' },
          ],
          routeScan: MOUNTED_ROUTES.map((r) => ({ ...r, status: r.line === 4 ? 'checked' : 'skipped' })),
          codeLines: [4],
        });
        steps.push({
          nodeId: 'me',
          segIndex: 3,
          hopNumber: 4,
          title: `No child "${s3}" under /api/users/me`,
          caption: 'Static route /api/users/me has no nested segments.',
          statusPill: '404 MISS',
          statusTone: 'err',
          telemetry: [
            { label: 'Parent', value: '/api/users/me' },
            { label: 'Missing', value: `/${s3}`, tone: 'err' },
            { label: 'Params', value: 'none' },
            { label: 'Handler', value: 'not invoked', tone: 'err' },
          ],
          routeScan: buildScanRows(null),
          codeLines: [4],
          ghostMiss: makeGhost('me', s3, 4),
        });
        return { segments, steps, matchedRoute: null };
      }

      const isInt = /^\d+$/.test(s2);
      if (!isInt) {
        steps.push({
          nodeId: 'id',
          segIndex: 2,
          hopNumber: 3,
          title: `Parameter ":id<int>" rejected "${s2}"`,
          caption: `Static "me" did not match "${s2}". Constraint <int> failed; handler skipped.`,
          statusPill: '404 GATE REJECT',
          statusTone: 'err',
          telemetry: [
            { label: 'Gate', value: ':id<int> failed', tone: 'err' },
            { label: 'Rejected', value: `"${s2}" (!int)`, tone: 'err' },
            { label: 'Params', value: 'none' },
            { label: 'Handler', value: 'not invoked', tone: 'err' },
          ],
          routeScan: buildScanRows(null, 5),
          codeLines: [5],
          gateState: 'reject',
          gateInput: s2,
          staticCheckedMiss: true,
        });
        return { segments, steps, matchedRoute: null };
      }

      const targetLine = segments.length >= 4 ? 6 : 5;
      steps.push({
        nodeId: 'id',
        segIndex: 2,
        hopNumber: 3,
        title: `Constraint <int> passed for "${s2}"`,
        caption: `Captured ctx.params.id = "${s2}" without regex backtracking.`,
        statusPill: segments.length === 3 ? '200 MATCH' : 'HOP 3 · GATE OK',
        statusTone: segments.length === 3 ? 'ok' : 'bun',
        telemetry: [
          { label: 'Branch', value: '/api/users/:id<int>', tone: 'ok' },
          { label: 'Gate', value: `<int> passed ("${s2}")`, tone: 'ok' },
          { label: 'ctx.params.id', value: `"${s2}"`, tone: 'fn' },
          { label: 'Handler', value: segments.length === 3 ? 'userById (line 5)' : 'continuing' },
        ],
        routeScan:
          segments.length === 3
            ? buildScanRows(5)
            : MOUNTED_ROUTES.map((r) => ({ ...r, status: r.line === 6 ? 'checked' : 'skipped' })),
        codeLines: [targetLine],
        gateState: 'pass',
        gateInput: s2,
      });

      if (segments.length === 3) {
        return { segments, steps, matchedRoute: '/api/users/:id<int>' };
      }

      if (s3 === 'posts') {
        if (segments.length === 4) {
          steps.push({
            nodeId: 'posts',
            segIndex: 3,
            hopNumber: 4,
            title: 'Matched /api/users/:id<int>/posts',
            caption: `Hop 4 matched static "posts" with ctx.params.id = "${s2}".`,
            statusPill: '200 MATCH · 4 HOPS',
            statusTone: 'ok',
            telemetry: [
              { label: 'Branch', value: '/api/users/:id/posts', tone: 'ok' },
              { label: 'Gate', value: `<int> passed ("${s2}")`, tone: 'ok' },
              { label: 'ctx.params.id', value: `"${s2}"`, tone: 'fn' },
              { label: 'Handler', value: 'userPosts (line 6)', tone: 'ok' },
            ],
            routeScan: buildScanRows(6),
            codeLines: [6],
            gateState: 'pass',
            gateInput: s2,
          });
          return { segments, steps, matchedRoute: '/api/users/:id<int>/posts' };
        }
        steps.push({
          nodeId: 'posts',
          segIndex: 3,
          hopNumber: 4,
          title: 'Entered static leaf "posts"',
          caption: `Hop 4 matched "posts" with ctx.params.id = "${s2}". Checking extra segment.`,
          statusPill: 'HOP 4',
          statusTone: 'bun',
          telemetry: [
            { label: 'Branch', value: '/api/users/:id/posts' },
            { label: 'Gate', value: `<int> passed ("${s2}")`, tone: 'ok' },
            { label: 'ctx.params.id', value: `"${s2}"`, tone: 'fn' },
            { label: 'Handler', value: 'pending' },
          ],
          routeScan: MOUNTED_ROUTES.map((r) => ({ ...r, status: r.line === 6 ? 'checked' : 'skipped' })),
          codeLines: [6],
          gateState: 'pass',
          gateInput: s2,
        });
        const extraSeg = segments[4];
        steps.push({
          nodeId: 'posts',
          segIndex: 4,
          hopNumber: 5,
          title: `No child "${extraSeg}" after /posts`,
          caption: 'Route /api/users/:id<int>/posts has no nested children.',
          statusPill: '404 MISS',
          statusTone: 'err',
          telemetry: [
            { label: 'Gate', value: `<int> passed ("${s2}")`, tone: 'ok' },
            { label: 'Missing', value: `/${extraSeg}`, tone: 'err' },
            { label: 'ctx.params.id', value: `"${s2}"` },
            { label: 'Handler', value: 'not invoked', tone: 'err' },
          ],
          routeScan: buildScanRows(null),
          codeLines: [6],
          gateState: 'pass',
          gateInput: s2,
          ghostMiss: makeGhost('posts', extraSeg, 5),
        });
        return { segments, steps, matchedRoute: null };
      }

      steps.push({
        nodeId: 'id',
        segIndex: 3,
        hopNumber: 4,
        title: `No child "${s3}" after /:id<int>`,
        caption: 'Constraint <int> passed, but only static child "posts" exists.',
        statusPill: '404 MISS',
        statusTone: 'err',
        telemetry: [
          { label: 'Gate', value: `<int> passed ("${s2}")`, tone: 'ok' },
          { label: 'Missing', value: `/${s3}`, tone: 'err' },
          { label: 'ctx.params.id', value: `"${s2}"` },
          { label: 'Handler', value: 'not invoked', tone: 'err' },
        ],
        routeScan: buildScanRows(null),
        codeLines: [6],
        gateState: 'pass',
        gateInput: s2,
        ghostMiss: makeGhost('id', s3, 4),
      });
      return { segments, steps, matchedRoute: null };
    }

    const missingApiChild = s1 ?? '(index)';
    steps.push({
      nodeId: 'api',
      segIndex: 1,
      hopNumber: 2,
      title: `No child "${missingApiChild}" under /api`,
      caption: 'Only chat, users, and webhooks exist under /api.',
      statusPill: '404 MISS',
      statusTone: 'err',
      telemetry: [
        { label: 'Parent', value: '/api' },
        { label: 'Missing', value: `/${missingApiChild}`, tone: 'err' },
        { label: 'Params', value: 'none' },
        { label: 'Handler', value: 'not invoked', tone: 'err' },
      ],
      routeScan: buildScanRows(null),
      codeLines: [3, 4, 7],
      ghostMiss: makeGhost('api', missingApiChild, 2),
    });
    return { segments, steps, matchedRoute: null };
  }

  steps.push({
    nodeId: 'root',
    segIndex: 0,
    hopNumber: 1,
    title: `No root child "${s0}" (1 lookup)`,
    caption: `Root "/" has no "${s0}" branch. Lookup exits immediately with 404.`,
    statusPill: '404 · 1 HOP MISS',
    statusTone: 'err',
    telemetry: [
      { label: 'Parent', value: '/' },
      { label: 'Missing', value: `/${s0}`, tone: 'err' },
      { label: 'Lookups', value: '1 map read', tone: 'bun' },
      { label: 'Handler', value: 'not invoked', tone: 'err' },
    ],
    routeScan: buildScanRows(null),
    codeLines: [1],
    ghostMiss: makeGhost('root', s0, 1),
  });
  return { segments, steps, matchedRoute: null };
}

const PRESETS = [
  { path: '/api/users/42/posts', tag: '4-hop' },
  { path: '/api/users/me', tag: 'static' },
  { path: '/api/users/abc', tag: 'reject' },
  { path: '/assets/logo.svg', tag: 'wild' },
] as const;

export function SegmentTrieVisualizer() {
  const [pathInput, setPathInput] = useState('/api/users/42/posts');
  const scenario = useMemo(() => buildTrieScenario(pathInput), [pathInput]);
  const [stepIdx, setStepIdx] = useState(() => scenario.steps.length - 1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);
  const [showCompare, setShowCompare] = useState(false);

  const safeIdx = Math.min(stepIdx, scenario.steps.length - 1);
  const currentStep = scenario.steps[safeIdx] ?? scenario.steps[0];
  const visitedNodes = useMemo(
    () => new Set(scenario.steps.slice(0, safeIdx + 1).map((s) => s.nodeId)),
    [scenario.steps, safeIdx],
  );

  const edgeHopMap = useMemo(() => {
    const map = new Map<string, number>();
    const slice = scenario.steps.slice(0, safeIdx + 1);
    for (let i = 1; i < slice.length; i += 1) {
      const prev = slice[i - 1];
      const curr = slice[i];
      if (prev.nodeId !== curr.nodeId) {
        map.set(`${prev.nodeId}->${curr.nodeId}`, curr.hopNumber);
      }
    }
    return map;
  }, [scenario.steps, safeIdx]);

  useEffect(() => {
    if (!playing) return;
    if (safeIdx >= scenario.steps.length - 1) {
      const stopId = window.setTimeout(() => setPlaying(false), 0);
      return () => window.clearTimeout(stopId);
    }
    const ms = Math.round(900 / speed);
    const id = window.setTimeout(() => {
      setStepIdx((prev) => Math.min(scenario.steps.length - 1, prev + 1));
    }, ms);
    return () => window.clearTimeout(id);
  }, [playing, speed, pathInput, safeIdx, scenario.steps.length]);

  const selectPath = useCallback((nextPath: string) => {
    const nextScenario = buildTrieScenario(nextPath);
    setPlaying(false);
    setPathInput(nextPath);
    setStepIdx(nextScenario.steps.length - 1);
  }, []);

  const handleCodeLineSelect = useCallback(
    (lineNum: number) => {
      const found = MOUNTED_ROUTES.find((r) => r.line === lineNum);
      if (found) selectPath(found.sample);
    },
    [selectPath],
  );

  const handleNodeKey = (event: KeyboardEvent<SVGGElement>, samplePath: string) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      selectPath(samplePath);
    }
  };

  const togglePlay = () => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStepIdx((prev) => (prev + 1) % scenario.steps.length);
      return;
    }
    if (playing) {
      setPlaying(false);
      return;
    }
    setStepIdx(0);
    setPlaying(true);
  };

  const activeNode = NODE_MAP[currentStep.nodeId];
  const isErr = currentStep.statusTone === 'err';
  const isOk = currentStep.statusTone === 'ok';
  const ghost = currentStep.ghostMiss;

  return (
    <VisualStage
      layout="stacked"
      ruleSummary="Segment Trie splits a URL on '/' and performs one map lookup per segment in O(depth). Priority order is #1 static, #2 :param<int>, #3 wildcard *."
      trackLabel="ƒ Functional · Router"
      trackTone="fn"
      stepIndex={safeIdx}
      totalSteps={scenario.steps.length}
      stepTitle={currentStep.title}
      stepCaption={currentStep.caption}
      statusPill={currentStep.statusPill}
      statusTone={currentStep.statusTone}
      telemetry={currentStep.telemetry}
      playing={playing}
      speed={speed}
      onPrev={() => {
        setPlaying(false);
        setStepIdx(Math.max(0, safeIdx - 1));
      }}
      onNext={() => {
        setPlaying(false);
        setStepIdx(Math.min(scenario.steps.length - 1, safeIdx + 1));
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
      onCodeLineSelect={handleCodeLineSelect}
      invariantText="Static segments (#1) take precedence over :param (#2) and wildcard * (#3) regardless of registration order."
      invariantActionLabel="Test /api/users/me"
      onInvariantAction={() => selectPath('/api/users/me')}
      controls={
        <div className="space-y-2">
          <label className="flex items-center gap-2 rounded-lg border border-[var(--ds-line-interactive)] bg-[var(--ds-code)] px-3 py-2 font-mono text-xs">
            <span className="font-bold text-[var(--ds-info-text)]">GET</span>
            <input
              type="text"
              maxLength={80}
              value={pathInput}
              onChange={(e) => selectPath(e.target.value)}
              aria-label="Test URL path in segment trie"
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
                  aria-pressed={active}
                  onClick={() => selectPath(preset.path)}
                  className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 font-mono text-[11px] transition-colors"
                  style={{
                    borderColor: active ? 'var(--ds-fn-border)' : 'var(--ds-line)',
                    backgroundColor: active ? 'var(--ds-fn-wash)' : 'var(--ds-page)',
                    color: active ? 'var(--ds-fn-text)' : 'var(--ds-fg-secondary)',
                  }}
                >
                  <span>{preset.path}</span>
                  <span className="hidden rounded bg-[var(--ds-card)] px-1 text-[10px] text-[var(--ds-fg-subtle)] sm:inline">
                    {preset.tag}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      }
      inspectorDetail={
        <div className="space-y-2">
          <button
            type="button"
            aria-expanded={showCompare}
            onClick={() => setShowCompare((open) => !open)}
            className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ds-line)] bg-[var(--ds-page)] px-2.5 font-mono text-[11px] font-medium text-[var(--ds-fg-secondary)] transition-colors hover:border-[var(--ds-line-strong)] hover:text-[var(--ds-fg)]"
          >
            {showCompare ? 'Hide flat-scan comparison' : `Compare trie (${currentStep.hopNumber} hops) vs flat scan (${flatScanCount(currentStep.routeScan)} checks)`}
          </button>
          {showCompare ? (
            <LookupTraceCompare
              trieLookups={currentStep.hopNumber}
              flatChecks={flatScanCount(currentStep.routeScan)}
              rows={currentStep.routeScan}
              onSelectLine={handleCodeLineSelect}
            />
          ) : null}
        </div>
      }
      canvas={
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                Path:
              </span>
              {scenario.segments.length === 0 ? (
                <span className="rounded border border-[var(--ds-line)] bg-[var(--ds-page)] px-2 py-0.5 text-[var(--ds-fg-muted)]">
                  /
                </span>
              ) : (
                scenario.segments.map((seg, i) => {
                  const isCurrent =
                    i === currentStep.segIndex ||
                    (Boolean(currentStep.wildcardTail) && i >= currentStep.segIndex);
                  const isDone = i < currentStep.segIndex;
                  const failedHere = isCurrent && isErr;
                  return (
                    <span
                      key={`${seg}-${i}`}
                      className="rounded-md border px-2 py-0.5 font-semibold"
                      style={{
                        borderColor: failedHere
                          ? 'var(--ds-err)'
                          : isCurrent
                            ? isOk
                              ? 'var(--ds-ok)'
                              : 'var(--ds-fn)'
                            : isDone
                              ? 'var(--ds-bun-border)'
                              : 'var(--ds-line)',
                        backgroundColor: failedHere
                          ? 'var(--ds-err-wash)'
                          : isCurrent
                            ? isOk
                              ? 'var(--ds-ok-wash)'
                              : 'var(--ds-fn-wash)'
                            : isDone
                              ? 'var(--ds-bun-wash)'
                              : 'var(--ds-page)',
                        color: failedHere
                          ? 'var(--ds-err-text)'
                          : isCurrent
                            ? isOk
                              ? 'var(--ds-ok-text)'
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
            <span className="font-mono text-[10.5px] text-[var(--ds-fg-subtle)]">
              Click any node to route
            </span>
          </div>

          <div className="ds-thin-scroll w-full overflow-x-auto rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-2">
            <svg
              viewBox="0 0 896 360"
              className="block h-auto w-full"
              role="img"
              aria-label={`Segment Trie tree at ${ghost ? `missing segment ${ghost.missingSegment}` : activeNode.label}`}
            >
              {TREE_NODES.map((node) => {
                if (!node.parent) return null;
                const parent = NODE_MAP[node.parent];
                const edgeVisited = visitedNodes.has(node.id) && visitedNodes.has(parent.id);
                const startX = parent.x + parent.w / 2;
                const endX = node.x - node.w / 2;
                const midX = (startX + endX) / 2;
                const midY = (parent.y + node.y) / 2;
                const hopNum = edgeHopMap.get(`${parent.id}->${node.id}`);
                const isRejectEdge =
                  edgeVisited && currentStep.gateState === 'reject' && node.id === 'id';
                const isBlockedDownstream =
                  currentStep.gateState === 'reject' && parent.id === 'id' && node.id === 'posts';

                return (
                  <g key={`edge-${parent.id}-${node.id}`}>
                    <path
                      d={`M ${startX} ${parent.y} C ${midX} ${parent.y}, ${midX} ${node.y}, ${endX} ${node.y}`}
                      fill="none"
                      stroke={
                        isRejectEdge || isBlockedDownstream
                          ? 'var(--ds-err)'
                          : edgeVisited
                            ? isOk
                              ? 'var(--ds-ok)'
                              : 'var(--ds-bun)'
                            : 'var(--ds-line-strong)'
                      }
                      strokeWidth={edgeVisited ? 2.6 : 1.4}
                      strokeDasharray={
                        node.kind === 'wild' || isBlockedDownstream ? '5 4' : undefined
                      }
                      opacity={safeIdx === 0 || edgeVisited || isBlockedDownstream ? 1 : 0.28}
                    />
                    {isBlockedDownstream ? (
                      <line
                        x1={midX}
                        y1={midY - 10}
                        x2={midX}
                        y2={midY + 10}
                        stroke="var(--ds-err)"
                        strokeWidth={3}
                        strokeLinecap="round"
                      />
                    ) : null}
                    {hopNum !== undefined ? (
                      <g transform={`translate(${midX}, ${midY})`}>
                        <circle
                          cx={0}
                          cy={0}
                          r={10}
                          fill={
                            isRejectEdge
                              ? 'var(--ds-err)'
                              : isOk
                                ? 'var(--ds-ok)'
                                : 'var(--ds-bun)'
                          }
                        />
                        <text
                          x={0}
                          y={4}
                          textAnchor="middle"
                          fontSize={11}
                          fontWeight={700}
                          fontFamily="var(--ds-font-mono)"
                          fill="var(--ds-card)"
                        >
                          {hopNum}
                        </text>
                      </g>
                    ) : null}
                  </g>
                );
              })}

              {ghost ? (() => {
                const parent = NODE_MAP[ghost.parentId];
                const startX = parent.x + parent.w / 2;
                const endX = ghost.targetX - 66;
                const midX = (startX + endX) / 2;
                const midY = (parent.y + ghost.targetY) / 2;
                const labelText = `${ghost.missingSegment.slice(0, 12)} ? 404`;
                return (
                  <g>
                    <path
                      d={`M ${startX} ${parent.y} C ${midX} ${parent.y}, ${midX} ${ghost.targetY}, ${endX} ${ghost.targetY}`}
                      fill="none"
                      stroke="var(--ds-err)"
                      strokeWidth={2.4}
                      strokeDasharray="6 4"
                    />
                    <g transform={`translate(${midX}, ${midY})`}>
                      <circle cx={0} cy={0} r={10} fill="var(--ds-err)" />
                      <text
                        x={0}
                        y={4}
                        textAnchor="middle"
                        fontSize={11}
                        fontWeight={700}
                        fontFamily="var(--ds-font-mono)"
                        fill="var(--ds-card)"
                      >
                        {ghost.hopNumber}
                      </text>
                    </g>
                    <rect
                      x={ghost.targetX - 66}
                      y={ghost.targetY - 20}
                      width={132}
                      height={40}
                      rx={10}
                      fill="var(--ds-err-wash)"
                      stroke="var(--ds-err)"
                      strokeWidth={2}
                      strokeDasharray="5 3"
                    />
                    <text
                      x={ghost.targetX}
                      y={ghost.targetY + 5}
                      textAnchor="middle"
                      fontSize={13}
                      fontWeight={700}
                      fontFamily="var(--ds-font-mono)"
                      fill="var(--ds-err-text)"
                    >
                      {labelText}
                    </text>
                  </g>
                );
              })() : null}

              {TREE_NODES.map((node) => {
                const isVisited = visitedNodes.has(node.id);
                const isCurrent = node.id === activeNode.id && !ghost;
                const isStaticCheckedMiss =
                  node.id === 'me' && Boolean(currentStep.staticCheckedMiss);
                const dimmed = safeIdx > 0 && !isVisited && !isStaticCheckedMiss;
                const isGateRejected = node.id === 'id' && currentStep.gateState === 'reject';
                const isGatePassed = node.id === 'id' && currentStep.gateState === 'pass';

                const fill =
                  isGateRejected || (isCurrent && isErr)
                    ? 'var(--ds-err-wash)'
                    : isCurrent && isOk
                      ? 'var(--ds-ok-wash)'
                      : isCurrent
                        ? 'var(--ds-fn-wash)'
                        : isVisited
                          ? 'var(--ds-bun-wash)'
                          : 'var(--ds-card)';

                const stroke =
                  isGateRejected || (isCurrent && isErr)
                    ? 'var(--ds-err)'
                    : isCurrent && isOk
                      ? 'var(--ds-ok)'
                      : isCurrent
                        ? 'var(--ds-fn)'
                        : isVisited
                          ? 'var(--ds-bun)'
                          : 'var(--ds-line-strong)';

                const textFill =
                  isGateRejected || (isCurrent && isErr)
                    ? 'var(--ds-err-text)'
                    : isCurrent && isOk
                      ? 'var(--ds-ok-text)'
                      : isCurrent
                        ? 'var(--ds-fn-text)'
                        : isVisited
                          ? 'var(--ds-bun-text)'
                          : 'var(--ds-fg)';

                return (
                  <g
                    key={node.id}
                    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                    role="button"
                    tabIndex={0}
                    aria-label={`Inspect route ${node.samplePath}`}
                    opacity={dimmed ? 0.34 : 1}
                    onClick={() => selectPath(node.samplePath)}
                    onKeyDown={(e) => handleNodeKey(e, node.samplePath)}
                    className="ds-focus cursor-pointer transition-opacity duration-200"
                  >
                    {isCurrent ? (
                      <rect
                        x={node.x - node.w / 2 - 4}
                        y={node.y - 24}
                        width={node.w + 8}
                        height={48}
                        rx={13}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={1.6}
                        opacity={0.45}
                      />
                    ) : null}
                    <rect
                      x={node.x - node.w / 2}
                      y={node.y - 20}
                      width={node.w}
                      height={40}
                      rx={10}
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={isCurrent ? 2.4 : 1.4}
                    />
                    <text
                      x={node.x}
                      y={node.y + 5}
                      textAnchor="middle"
                      fill={textFill}
                      fontSize={14}
                      fontWeight={isCurrent ? 700 : 600}
                      fontFamily="var(--ds-font-mono)"
                    >
                      {node.label}
                    </text>

                    {node.priorityTag && node.id !== 'id' ? (
                      <text
                        x={node.x}
                        y={node.id === 'me' ? node.y - 26 : node.y + 34}
                        textAnchor="middle"
                        fill={
                          isStaticCheckedMiss ? 'var(--ds-warn-text)' : 'var(--ds-fg-muted)'
                        }
                        fontSize={12}
                        fontWeight={isStaticCheckedMiss ? 700 : 500}
                        fontFamily="var(--ds-font-mono)"
                      >
                        {isStaticCheckedMiss ? 'me != input' : node.priorityTag}
                      </text>
                    ) : null}

                    {node.id === 'id' ? (
                      <text
                        x={node.x}
                        y={node.y + 35}
                        textAnchor="middle"
                        fill={
                          isGateRejected
                            ? 'var(--ds-err-text)'
                            : isGatePassed
                              ? 'var(--ds-ok-text)'
                              : 'var(--ds-fg-muted)'
                        }
                        fontSize={12}
                        fontWeight={isGateRejected || isGatePassed ? 700 : 500}
                        fontFamily="var(--ds-font-mono)"
                      >
                        {isGateRejected
                          ? `"${currentStep.gateInput ?? ''}" !int -> 404`
                          : isGatePassed
                            ? `PASS "${currentStep.gateInput ?? ''}"`
                            : '#2 param'}
                      </text>
                    ) : null}
                  </g>
                );
              })}
            </svg>
          </div>
        </div>
      }
    />
  );
}
