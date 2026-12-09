import { getDriver } from './index.js';

export function getToolVersion(tool) {
  try {
    return getDriver(tool).getVersion();
  } catch {
    return `${tool} (version unknown)`;
  }
}
