export class ClassError extends Error {
  readonly code: string;

  constructor(message: string, code = 'CLASS_ERROR') {
    super(message);
    this.name = 'ClassError';
    this.code = code;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class ModuleCollisionError extends ClassError {
  readonly moduleName: string;

  constructor(moduleName: string) {
    super(
      `Duplicate @Module class name "${moduleName}" detected in module graph. Each @Module class must have a unique class name.`,
      'CLASS_MODULE_COLLISION',
    );
    this.name = 'ModuleCollisionError';
    this.moduleName = moduleName;
  }
}
