export type Constructor<T = unknown> = new (...args: unknown[]) => T;

export type Token<T = unknown> = Constructor<T> | string | symbol;

export interface ClassProvider<T> {
  useClass: Constructor<T>;
}

export interface FactoryProvider<T> {
  useFactory: (...args: unknown[]) => T | Promise<T>;
  inject?: Token[];
}

export interface ValueProvider<T> {
  useValue: T;
}

export type Provider<T> = ClassProvider<T> | FactoryProvider<T> | ValueProvider<T>;

export type Scope = 'singleton' | 'transient' | 'request';

export interface ServiceOptions {
  scope?: Scope;
}

export interface RegisterOptions {
  scope?: Scope;
}

export interface Container {
  register<T>(token: Token<T>, provider: Provider<T>, options?: RegisterOptions): void;
  resolve<T>(token: Token<T>): T;
  resolveAsync<T>(token: Token<T>): Promise<T>;
  bootstrap(): Promise<void>;
  resolveAll<T>(token: Token<T>): T[];
  isRegistered<T>(token: Token<T>): boolean;
  clearInstances(): void;
  reset(): void;
  createChild(): Container;
}
