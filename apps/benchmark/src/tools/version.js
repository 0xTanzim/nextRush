/** Resolve the recorded version string for whichever benchmark driver is active. */

import { getDriver } from '../drivers/index.js';

export function getToolVersion(tool) {
  try {
    return getDriver(tool).getVersion();
  } catch {
    return `${tool} (version unknown)`;
  }
}
