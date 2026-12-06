import { driverCapabilities } from '../drivers/index.js';

export function loadModelFor(tool, rate) {
  if (driverCapabilities(tool).openLoop && Number.isInteger(rate) && rate > 0) {
    return { kind: 'open-loop', offeredRate: rate, coordinatedOmissionCorrected: true };
  }
  return { kind: 'closed-loop', offeredRate: null, coordinatedOmissionCorrected: false };
}
