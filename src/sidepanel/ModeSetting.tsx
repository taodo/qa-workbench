import { useEffect, useState } from 'react';
import { ui } from './reportLib.js';
import type { UiMode } from './reportLib.js';

const msg = (e: unknown) => e instanceof Error ? e.message : String(e);

/**
 * Full / Lite choice for the toolbar icon, right under the "QA Workbench" title. ONE radio set controls the preference
 * (stored by the worker with ui.setMode, so it survives a Chrome restart); the popup's "Use Full panel" switch changes the same value.
 */
export function ModeSetting() {
  const [mode, setMode] = useState<UiMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { let alive = true; ui.getMode().then(m => { if (alive) setMode(m); }, e => { if (alive) setError(msg(e)); }); return () => { alive = false; }; }, []);
  const choose = async (next: UiMode) => {
    const before = mode; setMode(next); setError(null);
    try { await ui.setMode(next); } catch (e) { setMode(before); setError(`Could not change the toolbar click: ${msg(e)}`); }
  };
  return (
    <div className="mode-pick" data-testid="mode-pick">
      <fieldset className="mode-choice" data-testid="mode-choice" disabled={mode === null && !error}>
        <legend className="sr-only">What the toolbar icon opens</legend>
        <label title="Click the toolbar icon to open this panel with every tool.">
          <input type="radio" name="ui-mode" value="full" data-testid="mode-full" checked={mode === 'full'} onChange={() => void choose('full')} />
          <span>Full panel</span></label>
        <label title="Click the toolbar icon for a small Start / Stop popup. After Stop this panel opens on the report.">
          <input type="radio" name="ui-mode" value="lite" data-testid="mode-lite" checked={mode === 'lite'} onChange={() => void choose('lite')} />
          <span>Quick popup (Lite)</span></label>
      </fieldset>
      <p className="hint small" data-testid="mode-hint">You can close the full panel while recording.</p>
      {error && <p className="error small" role="alert" data-testid="mode-error">{error}</p>}
    </div>
  );
}
