export type PackageCategory =
  | 'Core'
  | 'Class Runtime'
  | 'Security'
  | 'Request Data'
  | 'Responses'
  | 'Observability'
  | 'Real-time & Events'
  | 'Adapters'
  | 'Ecosystem'
  | 'Tooling';

export type PackageTypeBadge = 'Core' | 'Middleware' | 'Extension' | 'Adapter' | 'Tool';

export type PackageStatus = 'Stable' | 'New' | 'Deprecated';

export interface PackageEntry {

  readonly name: string;

  readonly category: PackageCategory;

  readonly type: PackageTypeBadge;

  readonly status: PackageStatus;

  readonly summary: string;

  readonly sinceVersion: string;
}
