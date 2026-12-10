// M6 (compare with baseline) lands in its own commit; AR-U ships the run result without it.
import type { RunComparison, Suite, SuiteRun } from './suiteLib.js';

export const useComparison = (_suite: Suite, _run: SuiteRun): RunComparison | null => null;
export function CompareView(_props: { suite: Suite; run: SuiteRun; cmp: RunComparison | null; onSuite: (s: Suite) => void; onRunsChanged: () => void }) { return null; }
