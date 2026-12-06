export {
    DEFAULT_CHECK_TIMEOUT_MS,
    DEFAULT_LIVEZ_PATH,
    DEFAULT_READYZ_PATH,
    HTTP_OK,
    HTTP_SERVICE_UNAVAILABLE,
    STATUS_ERROR,
    STATUS_OK
} from './constants';

export type {
    CheckFn,
    HealthInstance,
    HealthOptions,
    HealthResponseBody
} from './types';

export { health } from './middleware';
