export const NODE_FS = 'node:fs';
export const NODE_FS_PROMISES = 'node:fs/promises';
export const NODE_PATH = 'node:path';
export const NODE_CHILD_PROCESS = 'node:child_process';
export const NODE_MODULE = 'node:module';
export const NODE_URL = 'node:url';
export const NODE_PROCESS = 'node:process';
export const NODE_UTIL = 'node:util';
export const NODE_OS = 'node:os';

export async function getNodePath(): Promise<typeof import('node:path')> {
  return (await import(/* @vite-ignore */ NODE_PATH)) as typeof import('node:path');
}

export async function getNodeFsPromises(): Promise<typeof import('node:fs/promises')> {
  return (await import(/* @vite-ignore */ NODE_FS_PROMISES)) as typeof import('node:fs/promises');
}

export async function getNodeChildProcess(): Promise<typeof import('node:child_process')> {
  return (await import(/* @vite-ignore */ NODE_CHILD_PROCESS)) as typeof import('node:child_process');
}

export async function getNodeFs(): Promise<typeof import('node:fs')> {
  return (await import(/* @vite-ignore */ NODE_FS)) as typeof import('node:fs');
}

export async function getNodeOs(): Promise<typeof import('node:os')> {
  return (await import(/* @vite-ignore */ NODE_OS)) as typeof import('node:os');
}

export async function getNodeModule(): Promise<typeof import('node:module')> {
  return (await import(/* @vite-ignore */ NODE_MODULE)) as typeof import('node:module');
}

const DIST_SEGMENT = '/dist/';

const LOADER_RELATIVE_PATH = 'loaders/swc-loader.mjs';

function findDistRoot(fileUrlBase: string): string {
  const distIndex = fileUrlBase.lastIndexOf(DIST_SEGMENT);
  return fileUrlBase.slice(0, distIndex + DIST_SEGMENT.length);
}

export function resolveLoaderFromUrl(fileUrlBase: string): string {
  if (!fileUrlBase.includes(DIST_SEGMENT)) {
    return new URL('../loaders/swc-hooks.mjs', fileUrlBase).href;
  }

  const distRoot = findDistRoot(fileUrlBase);
  const loaderUrl = new URL(LOADER_RELATIVE_PATH, distRoot).href;
  return loaderUrl;
}

export function getSwcNodeRegisterPath(): string {
  return resolveLoaderFromUrl(import.meta.url);
}
