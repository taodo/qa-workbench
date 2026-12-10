// The installed entry point is bundled from the same compiled modules used by the extension.
export { toJmx, toK6 } from '../dist/perf/plans.js';
export { normalizeScenario, validateScenario, variablePattern } from '../dist/perf/scenario.js';
export { scrubEchoes } from '../dist/workspace/privacy.js';
