export const EXIT = Object.freeze({ PASS: 0, FAILURE: 1, USAGE: 2, ENVIRONMENT: 3, MISSING_TOOL: 4 });

export const EXIT_MEANING = Object.freeze({
  [EXIT.PASS]: 'pass',
  [EXIT.FAILURE]: 'failure',
  [EXIT.USAGE]: 'usage',
  [EXIT.ENVIRONMENT]: 'environment',
  [EXIT.MISSING_TOOL]: 'missing-tool',
});
