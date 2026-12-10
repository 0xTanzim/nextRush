import { pathToFileURL } from 'node:url';
import { captureStdoutLines } from '../output/stdout-capture.js';

const AX_CAPTURE = Symbol.for('nextrush.ax.capture');

export interface LoadedAppEntry {
  readonly exports: Readonly<Record<string, unknown>>;
  readonly captured: unknown;
  readonly logs: readonly string[];
}

type CaptureSlots = Record<symbol, unknown>;

function serverStub(): { close: () => Promise<void> } {
  return { close: () => Promise.resolve() };
}

export async function loadAppEntry(absPath: string): Promise<LoadedAppEntry> {
  const slots = globalThis as unknown as CaptureSlots;
  const hadPrevious = Object.prototype.hasOwnProperty.call(slots, AX_CAPTURE);
  const previous = slots[AX_CAPTURE];

  const capture: { target: unknown; hit: boolean } = { target: undefined, hit: false };
  slots[AX_CAPTURE] = (target: unknown) => {
    if (!capture.hit) {
      capture.target = target;
      capture.hit = true;
    }
    return serverStub();
  };

  try {
    const run = await captureStdoutLines(
      (): Promise<Readonly<Record<string, unknown>>> => import(pathToFileURL(absPath).href),
    );
    return {
      exports: run.value,
      captured: capture.hit ? capture.target : undefined,
      logs: run.lines,
    };
  } finally {
    if (hadPrevious) {
      slots[AX_CAPTURE] = previous;
    } else {
      Reflect.deleteProperty(slots, AX_CAPTURE);
    }
  }
}
