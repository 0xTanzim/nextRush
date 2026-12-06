export function loadModelFor(tool, rate) {
  if (tool === 'oha' && Number.isInteger(rate) && rate > 0) {
    return { kind: 'open-loop', offeredRate: rate, coordinatedOmissionCorrected: true };
  }
  return { kind: 'closed-loop', offeredRate: null, coordinatedOmissionCorrected: false };
}
