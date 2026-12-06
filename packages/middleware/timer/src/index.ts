export type {
    DetailedTimerOptions,
    Middleware,
    ServerTimingOptions,
    TimeGetter,
    TimerContext,
    TimerOptions,
    TimingResult
} from './types';

export {
    DEFAULT_HEADER,
    DEFAULT_METRIC,
    DEFAULT_PRECISION,
    DEFAULT_STATE_KEY,
    DEFAULT_SUFFIX,
    MAX_PRECISION,
    SERVER_TIMING_HEADER,
    defaultTimeGetter
} from './constants';

export {
    detailedTimer,
    responseTime,
    serverTiming,
    timer
} from './middleware';
