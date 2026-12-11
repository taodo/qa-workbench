import { useEffect, useState } from 'react';
import { ui } from './reportLib.js';
import type { UiMode } from './reportLib.js';

const msg = (e: unknown) => e instanceof Error ? e.message : String(e);

/** Full / Lite choice for the toolbar icon. Stored by the worker (ui.setMode); easy to switch back from here or from the popup. */
export function ModeSetting() {
  const [mode, setMode] = useState<UiMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { let alive = true; ui.getMode().then(m => { if (alive) setMode(m); }, e => { if (alive) setError(msg(e)); }); return () => { alive = false; }; }, []);
  const choose = async (next: UiMode) => {
    const before = mode; setMode(next); setError(null);
    try { await ui.setMode(next); } catch (e) { setMode(before); setError(`Could not change the toolbar click: ${msg(e)}`); }
  };
  return (
    <details className="settings" data-testid="settings">
      <summary>Settings{mode ? <span className="hint small"> · toolbar click: {mode === 'lite' ? 'Quick popup (Lite)' : 'Open panel (Full)'}</span> : null}</summary>
      <fieldset className="mode-choice" data-testid="mode-choice" disabled={mode === null && !error}>
        <legend>Toolbar click</legend>
        <label><input type="radio" name="ui-mode" value="full" data-testid="mode-full" checked={mode === 'full'} onChange={() => void choose('full')} />
          <span><strong>Open panel (Full)</strong><br /><span className="hint small">Click the icon to open this panel with every tool.</span></span></label>
        <label><input type="radio" name="ui-mode" value="lite" data-testid="mode-lite" checked={mode === 'lite'} onChange={() => void choose('lite')} />
          <span><strong>Quick popup (Lite)</strong><br /><span className="hint small">Click the icon for Start / Stop. After Stop this panel opens on the report. Change it back here any time.</span></span></label>
        {error && <p className="error small" role="alert" data-testid="mode-error">{error}</p>}
      </fieldset>
    </details>
  );
}
