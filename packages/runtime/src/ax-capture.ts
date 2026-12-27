export type AxCaptureFn = (target: unknown) => unknown;
export type AxCaptureProvider = () => AxCaptureFn | undefined;

let activeAxCaptureProvider: AxCaptureProvider | undefined;

export function registerAxCaptureProvider(provider: AxCaptureProvider | undefined): void {
  activeAxCaptureProvider = provider;
}

export function getActiveAxCapture(): AxCaptureFn | undefined {
  return activeAxCaptureProvider?.();
}
