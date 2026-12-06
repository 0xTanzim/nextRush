export const DRIVER_CAPABILITY_DEFAULTS = Object.freeze({
  publishable: true,
  openLoop: false,
  defaultRank: null,
});

export const DRIVER_DOCTOR_ROLES = Object.freeze(['required', 'optional', 'none']);

export function capabilitiesOf(driver) {
  return Object.freeze({ ...DRIVER_CAPABILITY_DEFAULTS, ...(driver?.capabilities ?? {}) });
}

export function doctorSpecOf(driver) {
  const spec = driver?.doctor;
  if (!spec || !driver.binary) return null;
  return { role: spec.role, purpose: spec.purpose ?? null, install: spec.install ?? null, binary: driver.binary };
}

export function validateDriver(driver) {
  if (typeof driver?.id !== 'string' || driver.id === '') {
    throw new Error('Driver must provide { id, run }');
  }
  if (typeof driver.run !== 'function') {
    throw new Error(`Driver "${driver.id}" must provide { id, run }`);
  }
  for (const method of ['isAvailable', 'getVersion']) {
    if (driver[method] !== undefined && typeof driver[method] !== 'function') {
      throw new Error(`Driver "${driver.id}": ${method} must be a function`);
    }
  }
  const capabilities = driver.capabilities ?? {};
  for (const key of Object.keys(capabilities)) {
    if (!Object.hasOwn(DRIVER_CAPABILITY_DEFAULTS, key)) {
      throw new Error(
        `Driver "${driver.id}": unknown capability "${key}" (known: ${Object.keys(DRIVER_CAPABILITY_DEFAULTS).join(', ')})`
      );
    }
  }
  if (driver.doctor !== undefined && !DRIVER_DOCTOR_ROLES.includes(driver.doctor?.role)) {
    throw new Error(`Driver "${driver.id}": doctor.role must be one of ${DRIVER_DOCTOR_ROLES.join(', ')}`);
  }
  return driver;
}

export function describeRequest(opts) {
  return {
    url: opts.url,
    method: opts.scenario?.method ?? opts.method ?? 'GET',
    headers: opts.scenario?.headers ?? opts.headers,
    body: opts.scenario?.body ?? opts.body,
    connections: opts.connections,
    threads: opts.threads,
    duration: opts.duration,
    pinCores: opts.pinCores ?? null,
  };
}
