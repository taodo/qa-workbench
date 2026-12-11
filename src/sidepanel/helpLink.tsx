/** "How to use" entry points. The guide is a separate extension page (help/index.html#section), so the panel and its state are never unmounted. */
export type HelpSection = 'getting-started' | 'live-capture' | 'assertions' | 'findings' | 'api-workspace' | 'performance-lab' | 'suites' | 'report' | 'export' | 'limitations';

const HELP_PATH = 'help/index.html';
const pinnedTab = Number(new URLSearchParams(location.search).get('tabId')) || null;

/** Opens the guide at `section` in a tab. An already open guide tab is focused and moved to the section instead of opening a second one. */
export async function openHelp(section: HelpSection): Promise<void> {
  const base = chrome.runtime.getURL(HELP_PATH);
  const url = `${base}#${section}`;
  const open = (await chrome.tabs.query({})).find(tab => (tab.url ?? '').split('#')[0] === base);
  if (open?.id !== undefined) {
    await chrome.tabs.update(open.id, { url, active: true });
    if (open.windowId !== undefined) await chrome.windows.update(open.windowId, { focused: true });
    return;
  }
  const current = pinnedTab !== null ? await chrome.tabs.get(pinnedTab).catch(() => undefined)
    : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  // openerTabId: closing the guide returns to the tab the QA was on (the recorded tab when they were on it).
  await chrome.tabs.create({ url, active: true, ...(current?.id !== undefined ? { openerTabId: current.id } : {}) });
}

export function HelpButton({ section, label = 'How to use', title, className = 'help-link' }: {
  section: HelpSection; label?: string; title?: string; className?: string;
}) {
  return (
    <button type="button" className={className} data-testid={`help-${section}`} aria-label={`${label}: open the guide in a new tab`}
      title={title ?? 'Opens the illustrated guide in a new tab. Your recording and drafts stay as they are.'}
      onClick={() => { void openHelp(section); }}>
      <span aria-hidden="true">?</span> {label}
    </button>
  );
}
