import type { HandlerEntry, PrecedenceKey, TrieNode } from './segment-trie';
import type { WalkFrame } from './walk-pool';

export function scanConstrainedChildren(
  frame: WalkFrame,
  constrained: readonly TrieNode[],
  remMask: number,
  decoded: string,
): number {
  let firstValidIdx = -1;
  let validMask = 0;
  let scannedTo = -1;
  for (let i = 0; i < constrained.length; i++) {
    scannedTo = i;
    const childNode = constrained[i]!;
    if (
      ((childNode.depthMask ?? -1) & remMask) !== 0 &&
      (childNode.constraintValidator === undefined ||
        childNode.constraintValidator(decoded))
    ) {
      if (i < 31) validMask |= 1 << i;
      if (firstValidIdx === -1) {
        firstValidIdx = i;
      } else {
        frame.constrainedValidMask = validMask;
        frame.constrainedScannedTo = scannedTo;
        return -(firstValidIdx + 2);
      }
    }
  }
  frame.constrainedValidMask = validMask;
  frame.constrainedScannedTo = scannedTo;
  return firstValidIdx;
}

export function shouldReplaceBestMatch(
  bestEntry: HandlerEntry | null,
  bestKey: PrecedenceKey | null,
  key: PrecedenceKey,
  compare: (a: PrecedenceKey, b: PrecedenceKey) => number,
): boolean {
  return bestEntry === null || compare(key, bestKey!) < 0;
}
