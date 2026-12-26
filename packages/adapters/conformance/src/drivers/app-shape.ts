import { createApp, type Application } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import type { DispatchInit } from './types';

export function buildConformanceApp(init: DispatchInit | undefined): Application {
  const proxy = init?.proxy ?? false;
  return init?.beforeBoot === true
    ? createApp({ proxy, router: createRouter() })
    : createApp({ proxy });
}
