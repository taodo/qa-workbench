import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CaptureCommand, CaptureEvent, CaptureReply, NetworkEvent } from '../shared/events.js';
import type { ConsoleEvent } from '../shared/events.js';
import type { SessionMeta, StoredEvent } from '../store/index.js';
import { bindSessionProfile, getSessionProfile, getUiState, listProfiles, saveProfile, setUiState } from '../store/index.js';
import { captureFields } from '../profiles/index.js';
import type { Profile } from '../profiles/index.js';
import { fromSample, ProfileEditor, VerdictList } from './Profiles.js';
import { BugControls, CopyReport, ExtrasContext, ExtrasProvider, FindingsView, useExtras } from './Findings.js';
import { deriveFindings, eventKey, subjectKey } from '../report/index.js';
import { clock, duration, hostOf, summarize } from './format.js';
import { useSession } from './useSession.js';
import { apiTraffic, applyFilters, hiddenReasons, isFiltering, noFilters, predicates, RESOURCE_TYPES, STATUS_CLASSES, useIgnoredHosts } from './filters.js';
import type { FilterContext, Filters } from './filters.js';
import { technicalFindings } from '../technical/index.js';
import type { BodyCategory } from '../technical/index.js';
import { bodyAvailability } from '../technical/index.js';
import { TechnicalFindings, technicalKey } from './Findings.js';
import { RequestId } from './RequestId.js';
import { TabContext } from './TabContext.js';
import { PerfOpenContext, WorkspaceEntry, WorkspaceOpenContext, WorkspaceView } from './Workspace.js';
import type { WorkspaceTarget } from './Workspace.js';
import { PerfLabView } from './Perf.js';
import { ReportView } from './Report.js';
import { ModeSetting } from './ModeSetting.js';
import { useViewAlign } from './viewScroll.js';
import { ui } from './reportLib.js';
import { SuitesOpenContext, SuitesView } from './Suites.js';
import { ExportBar, IssueSummaryCard, useSummary } from './Summary.js';
import { perf } from './perfLib.js';
import { HelpButton } from './helpLink.js';
import type { HelpSection } from './helpLink.js';
import type { IssueGroup } from '../summary/types.js';

const RENDER_LIMIT = 1000;

/** Only requests whose JSON response shape was read can be mapped into a profile. */
const mappable = (event: NetworkEvent) => event.body.status === 'read' && !!event.body.json;
const where = (m: { method: string; host: string; route: string }) => `${m.method} ${m.host}${m.route}`;
const assertionLine = (profile: Profile | null | undefined, set: ReturnType<typeof deriveFindings> | null) =>
  !profile || !set ? 'custom assertions were not executed (monitoring only: no profile was selected before Start). HTTP status is not an assertion result'
    : set.checked === 0 ? `none ran (no request matched profile ${profile.name})`
      : `${set.checked} checked against ${profile.name}: PASS ${set.counts.PASS}, FAIL ${set.counts.FAIL}, INCONCLUSIVE ${set.counts.INCONCLUSIVE}, skipped ${set.skipped}`;

function CreateList({ samples, onPick, close }: { samples: NetworkEvent[]; onPick: (event: NetworkEvent) => void; close: () => void }) {
  const unique = [...new Map(samples.filter(mappable).map(event => [where(event), event])).values()].slice(-50);
  return (
    <section className="create-list" aria-label="Create profile">
      <h2>Create profile</h2>
      {unique.length
        ? <>
            <p className="hint">Pick the JSON request to map. Fields and assertions come next.</p>
            <ul>{unique.map(event => <li key={event.id} data-testid="mappable">
              <span className="mono wrap">{where(event)}</span>
              <button type="button" onClick={() => onPick(event)}>Map this request</button>
            </li>)}</ul>
          </>
        : <p className="hint" data-testid="create-hint">Record once, then pick a JSON request to map.
          {samples.length ? ' No captured request has a readable JSON response.' : ''}</p>}
      <button type="button" onClick={close}>Close</button>
    </section>
  );
}

function NoMatch({ profile, samples, recording, onPick, onEdit }: {
  profile: Profile; samples: NetworkEvent[]; recording: boolean; onPick: () => void; onEdit: () => void;
}) {
  const seen = [...new Set(samples.map(where))];
  return (
    <section className="no-match" aria-label="No match" data-testid="no-match">
      <h2>{recording ? 'No match yet' : 'No match'}: no assertions ran</h2>
      <p>{samples.length} request{samples.length === 1 ? '' : 's'} seen; none matched profile <strong>{profile.name}</strong>.
        This is not a pass: nothing was checked.</p>
      <p>Profile expects <span className="mono wrap">{where(profile.matcher)}</span></p>
      <p>Seen: {seen.length
        ? <span className="mono wrap">{seen.slice(0, 5).join(' · ')}{seen.length > 5 ? ` · +${seen.length - 5} more` : ''}</span>
        : 'no requests yet'}</p>
      <div className="actions">
        <button type="button" onClick={onPick}>Pick a sample to map</button>
        <button type="button" onClick={onEdit}>Edit profile</button>
      </div>
    </section>
  );
}

interface Target { tabId: number; host: string | null }

/** `?tabId=N` pins the target tab (used when the panel page is opened as a tab for testing). */
const pinned = Number(new URLSearchParams(location.search).get('tabId')) || null;

/**
 * The T02 extension-page harness can still request sample fields without a QA profile.
 */
const responseFields = (new URLSearchParams(location.search).get('fields') ?? '')
  .split(',').filter(Boolean).map(name => [name]);

function useTarget(): Target | null {
  const [target, setTarget] = useState<Target | null>(null);
  useEffect(() => {
    let alive = true;
    const resolve = async () => {
      try {
        const tab = pinned !== null
          ? await chrome.tabs.get(pinned)
          : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
        if (alive) setTarget(tab?.id === undefined ? null : { tabId: tab.id, host: hostOf(tab.url) });
      } catch { if (alive) setTarget(null); }
    };
    void resolve();
    chrome.tabs.onActivated.addListener(resolve);
    chrome.tabs.onUpdated.addListener(resolve);
    chrome.windows.onFocusChanged.addListener(resolve);
    return () => {
      alive = false;
      chrome.tabs.onActivated.removeListener(resolve);
      chrome.tabs.onUpdated.removeListener(resolve);
      chrome.windows.onFocusChanged.removeListener(resolve);
    };
  }, []);
  return target;
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

async function send(message: CaptureCommand | { type: 'session.clear'; sessionId: string }) {
  const reply = await chrome.runtime.sendMessage(message) as CaptureReply | undefined;
  if (!reply?.ok) throw new Error(reply?.error ?? 'No reply from the capture worker');
  return reply;
}

const STATE = {
  idle: { icon: '○', label: 'Not started' },
  recording: { icon: '●', label: 'Recording' },
  stopped: { icon: '■', label: 'Ended' },
  interrupted: { icon: '⚠', label: 'Capture interrupted' },
} as const;

export function App() {
  const { loaded, session, rows } = useSession();
  const target = useTarget();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [selected, setSelected] = useState('');
  const [editor, setEditor] = useState<{ profile: Profile; sample?: NetworkEvent } | null>(null);
  const [creating, setCreating] = useState(false);
  const [filters, setFilters] = useState<Filters>(noFilters);
  const [ignoredHosts, addIgnored, removeIgnored] = useIgnoredHosts();
  const [sessionHost, setSessionHost] = useState<string | null>(null);
  const [binding, setBinding] = useState<{ id: string; profile: Profile | null } | null>(null);
  const sessionId = session?.sessionId;
  const activeProfile = binding?.id === sessionId ? binding?.profile : null;
  const allEvents = useMemo(() => rows.map(row => row.event), [rows]);
  const samples = useMemo(() => allEvents.filter(event => event.kind === 'network'), [allEvents]);
  const chosen = profiles.find(profile => profile.id === selected);
  const state = session?.state ?? 'idle';
  const now = useNow(state === 'recording');
  const [view, setView] = useState<'timeline' | 'findings' | 'workspace' | 'perf' | 'suites' | 'report'>('timeline');
  const [suiteOpen, setSuiteOpen] = useState<string | null>(null);
  const openSuites = useCallback((suiteId?: string) => { setSuiteOpen(suiteId ?? null); setView('suites'); }, []);
  const [expanded, setExpanded] = useState(false);
  const [wsTarget, setWsTarget] = useState<WorkspaceTarget>({ kind: 'home' });
  const [perfNotice, setPerfNotice] = useState<string | null>(null);
  const openPerf = useCallback((notice: string) => { setPerfNotice(notice); setView('perf'); }, []);
  const openInWorkspace = useCallback((eventId: string) => { setWsTarget({ kind: 'event', eventId }); setView('workspace'); }, []);
  // Work in progress belongs to the session: a new session starts at the Workspace home, the same session restores after a reopen.
  // Views remount when the session they belong to is replaced (Clear, new session), not when the first session starts.
  const generation = useRef({ id: sessionId, n: 0 });
  if (generation.current.id !== sessionId) generation.current = { id: sessionId, n: generation.current.n + (generation.current.id ? 1 : 0) };
  const [uiReady, setUiReady] = useState<string | null>(null);
  useEffect(() => {
    setWsTarget({ kind: 'home' });
    if (!loaded || !sessionId) { setUiReady(null); return; }
    let alive = true;
    void getUiState<{ view: typeof view; wsTarget: WorkspaceTarget }>(sessionId).catch((): { view?: typeof view; wsTarget?: WorkspaceTarget } => ({})).then(ui => {
      if (!alive) return;
      if (ui.view) setView(ui.view);
      if (ui.wsTarget) setWsTarget(ui.wsTarget);
      setUiReady(sessionId);
    });
    return () => { alive = false; };
  }, [loaded, sessionId]);
  useEffect(() => {
    if (sessionId && uiReady === sessionId) void setUiState(sessionId, { view, wsTarget }).catch(() => {});
  }, [view, wsTarget, uiReady, sessionId]);
  // Session report: Stop (Full) lands on the report of the session just stopped; Lite opens the panel with an intent (ui.takeIntent).
  const [reportId, setReportId] = useState<string | null>(null);
  const takeIntent = useCallback(() => {
    ui.takeIntent().then(intent => { if (intent?.view === 'report') { setReportId(intent.sessionId); setView('report'); } }, () => {});
  }, []);
  useEffect(() => {
    takeIntent();
    const onVisible = () => { if (document.visibilityState === 'visible') takeIntent(); };
    window.addEventListener('focus', takeIntent); document.addEventListener('visibilitychange', onVisible);
    return () => { window.removeEventListener('focus', takeIntent); document.removeEventListener('visibilitychange', onVisible); };
  }, [takeIntent]);
  const lastState = useRef<{ id?: string; state: string }>({ state: 'idle' });
  const [openEvidence, setOpenEvidence] = useState<{ id: string; n: number } | null>(null);
  // After a view switch the chosen section starts just below the sticky status strip (or stays put when already visible).
  const panelRef = useRef<HTMLElement>(null);
  const align = useViewAlign(panelRef, view === 'report' ? `report:${reportId ?? sessionId ?? ''}` : view);
  const ended = !!session && state !== 'recording';
  const helpSection: HelpSection = view === 'report' ? 'report' : view === 'workspace' ? 'api-workspace' : view === 'perf' ? 'performance-lab' : view === 'suites' ? 'suites'
    : !session ? 'getting-started' : view === 'findings' ? 'findings' : 'live-capture';
  const webSummary = useSummary(ended && sessionId ? () => perf.webSummary(sessionId) : null, ended && sessionId ? `${sessionId}:${state}` : '');
  const extras = useExtras(sessionId);
  const findingSet = useMemo(() => activeProfile ? deriveFindings(allEvents, activeProfile) : null,
    [allEvents, activeProfile]);

  useEffect(() => {
    void listProfiles().then(setProfiles, error => setError(String(error)));
  }, []);
  useEffect(() => {
    let alive = true;
    if (sessionId) void getSessionProfile(sessionId).then(profile => {
      if (alive) setBinding(current => current?.id === sessionId ? current : { id: sessionId, profile });
    }, error => { if (alive) setError(String(error)); });
    return () => { alive = false; };
  }, [sessionId]);

  const run = useCallback(async (message: Parameters<typeof send>[0], profile?: Profile) => {
    setPending(true); setError(null);
    try {
      const reply = await send(message);
      if (message.type === 'capture.start') {
        const id = reply.events.find(event => event.kind === 'capture-status' && event.status === 'started')?.sessionId;
        if (id && profile) {
          await bindSessionProfile(id, profile);
          setBinding({ id, profile });
        }
      }
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setPending(false); }
  }, []);

  useEffect(() => { if (state === 'recording') setConfirmClear(false); }, [state]);
  // The report exists only for a finished session: a new recording on top of the report view would show an empty body.
  useEffect(() => { if (state === 'recording' && view === 'report') setView('timeline'); }, [state, view]);
  useEffect(() => {
    const before = lastState.current;
    lastState.current = { id: sessionId, state };
    if (before.state === 'recording' && before.id === sessionId && state === 'stopped' && sessionId) { setReportId(sessionId); setView('report'); }
  }, [state, sessionId]);

  const start = () => target && run({
    type: 'capture.start', tabId: target.tabId,
    options: { responseFields: chosen ? captureFields(chosen) : responseFields },
  }, chosen);
  const editFromSample = (sample: NetworkEvent) => { setCreating(false); setEditor({
    profile: chosen ?? fromSample(sample), sample,
  }); };
  const createFromSample = (sample: NetworkEvent) => { setCreating(false); setEditor({ profile: fromSample(sample), sample }); };
  const sessionTabId = session?.tabId;
  useEffect(() => {
    if (sessionTabId === undefined) { setSessionHost(null); return; }
    chrome.tabs.get(sessionTabId).then(tab => setSessionHost(hostOf(tab.url)), () => setSessionHost(null));
  }, [sessionTabId, session?.state]);
  const filterCtx: FilterContext = useMemo(() => ({
    tabHost: sessionHost ?? (samples.find(event => event.targetDepth === 0)?.host ?? ''), ignoredHosts,
  }), [sessionHost, samples, ignoredHosts]);
  const visibleRows = useMemo(() => applyFilters(rows, filters, filterCtx), [rows, filters, filterCtx]);
  const filteringNow = isFiltering(filters, filterCtx);
  const exportFilter = useMemo(() => filteringNow ? {
    description: predicates(filters, filterCtx).map(p => p.label).join('; '),
    shown: visibleRows.filter(r => r.event.kind === 'network').length, total: rows.filter(r => r.event.kind === 'network').length,
  } : undefined, [filteringNow, filters, filterCtx, visibleRows, rows]);
  // Evidence from the summary: show the real row. Clears view filters so the row is visible; stored data is untouched.
  const showRow = useCallback((_: IssueGroup, ref: string) => { setFilters(noFilters); setView('timeline'); setOpenEvidence(current => ({ id: ref, n: (current?.n ?? 0) + 1 })); }, []);
  const [evidenceMissing, setEvidenceMissing] = useState<string | null>(null);
  useEffect(() => {
    if (!openEvidence || view !== 'timeline') return;
    const timer = setTimeout(() => {
      align.current.cancel();   // the evidence row is scrolled into view on purpose, below
      const li = [...document.querySelectorAll<HTMLElement>('[data-event-id]')].find(el => el.dataset.eventId === openEvidence.id);
      if (!li) { setEvidenceMissing(openEvidence.id); return; }
      setEvidenceMissing(null);
      const details = li.querySelector('details'); if (details) details.open = true;
      li.scrollIntoView({ block: 'center' });
      // A tall opened row loses its summary line when centered: bring its top back into the list.
      const list = li.closest<HTMLElement>('.timeline');
      if (list) { const lost = list.getBoundingClientRect().top - li.getBoundingClientRect().top; if (lost > 0) list.scrollTop -= lost; }
      li.dataset.evidence = 'true'; setTimeout(() => delete li.dataset.evidence, 4000);
    }, 50);
    return () => clearTimeout(timer);
  }, [openEvidence, view]);
  const techFindings = useMemo(() => technicalFindings(allEvents), [allEvents]);
  const modeProfile = state === 'recording' ? activeProfile : chosen;
  const noMatch = !!session && !!activeProfile && !!findingSet && findingSet.checked === 0;
  const canStart = !!target?.host && !pending;
  const meta = STATE[state];
  const events = session ? session.network + session.console : 0;
  const elapsed = session ? (state === 'recording' ? now : session.endedAt ?? now) - session.startedAt : 0;

  return (
    <ExtrasProvider value={extras}>
    <WorkspaceOpenContext.Provider value={openInWorkspace}>
    <PerfOpenContext.Provider value={openPerf}>
    <SuitesOpenContext.Provider value={openSuites}>
    <main ref={panelRef} className={['panel', editor && 'editing-profile', expanded && view === 'timeline' && 'tl-expanded'].filter(Boolean).join(' ')}>
      <header className="head">
        <h1 className="brand"><img className="logo" src="../icons/icon-32.png" width="20" height="20" alt="" />QA Workbench</h1>
        <ModeSetting />
        {/* The report opens straight at the findings: the session facts, profile picker and counters stay on the other views. */}
        {view !== 'report' && <>
        {loaded && <Detail session={session} target={target} elapsed={elapsed} events={events} />}
        {session && state !== 'recording' && target && target.tabId !== session.tabId && (
          <p className="hint" data-testid="other-tab-note">
            {`A new Start would record the selected tab #${target.tabId}${target.host ? ` (${target.host})` : ''}.`}
          </p>
        )}
        <section className="profile-toolbar" aria-label="Profiles">
          <label>Capture profile<select value={selected} onChange={event => {
            setSelected(event.target.value); setEditor(null);
          }} disabled={pending || state === 'recording'}>
            <option value="">No profile (monitoring only)</option>
            {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
          </select></label>
          {chosen && <button type="button" onClick={() => { setCreating(false); setEditor({ profile: chosen }); }}>Edit selected profile</button>}
          <button type="button" aria-expanded={creating} onClick={() => { setEditor(null); setCreating(open => !open); }}>Create profile</button>
        </section>
        {findingSet && findingSet.checked + findingSet.skipped > 0 && (
          <p className="head-counts" data-testid="head-counts">
            <span className="mono">{findingSet.checked}</span> requests checked ·{' '}
            <span className="mono">{findingSet.counts.PASS + findingSet.counts.FAIL + findingSet.counts.INCONCLUSIVE}</span> assertion results:{' '}
            <span className="v-PASS">✓ {findingSet.counts.PASS} PASS</span>{' '}
            <span className="v-FAIL">✗ {findingSet.counts.FAIL} FAIL</span>{' '}
            <span className="v-INCONCLUSIVE">? {findingSet.counts.INCONCLUSIVE} INCONCLUSIVE</span> · {findingSet.skipped} skipped
          </p>
        )}
        {session && (
          <p className="head-counts" data-testid="head-technical">
            Technical findings: <span className="mono">{techFindings.length}</span>
            {techFindings.length > 0 && <> ({[...new Set(techFindings.map(item => item.kind))].join(', ')})</>}
          </p>
        )}
        </>}
      </header>
      <div className="strip" data-testid="strip">
        <div className="strip-row">
            <p className={`state state-${state}`} role="status">
              <span aria-hidden="true" className="icon">{meta.icon}</span>
              <span className="state-label">{meta.label}</span>
            </p>
          <div className="actions">
            {state === 'recording'
              ? <button type="button" className="primary" disabled={pending}
                  onClick={() => run({ type: 'capture.stop' })}>Stop recording</button>
              : <button type="button" className="primary" disabled={!canStart} onClick={start}>
                  {session ? 'Start new session' : 'Start recording'}</button>}
            {session && state !== 'recording' && !confirmClear &&
              <button type="button" onClick={() => setConfirmClear(true)}>Clear session</button>}
          </div>
        </div>
        <div className="strip-row">
          <p className={`mode ${modeProfile ? 'mode-validating' : 'mode-monitoring'}`} data-testid="mode" title={modeProfile ? `Validating: profile ${modeProfile.name}` : undefined}>
            {modeProfile
              ? `Validating: profile ${modeProfile.name} · ${modeProfile.rules.length} assertion${modeProfile.rules.length === 1 ? '' : 's'} · matches ${modeProfile.matcher.method} ${modeProfile.matcher.host}${modeProfile.matcher.route}`
              : 'Monitoring only: no assertions run'}
          </p>
          {session && (
            <p className="strip-counts" data-testid="strip-counts">
              Technical <span className="mono">{techFindings.length}</span> · Assertion FAIL <span className="mono">{findingSet ? findingSet.counts.FAIL : 0}</span>
            </p>
          )}
        </div>
        {session && <TabContext session={session} />}
      </div>
      <div className="strip-notes">
        {state !== 'recording' && session && <p className="hint small">Starting a new session replaces the stored one.</p>}
        {state !== 'recording' && !target?.host &&
          <p className="hint">Select a tab showing an http(s) page, then Start.</p>}
        {confirmClear && session && (
          <div className="confirm" role="group" aria-label="Confirm clear session">
            <p>Delete this session and its {events} events from this browser?</p>
            <button type="button" className="danger" disabled={pending}
              onClick={async () => { await run({ type: 'session.clear', sessionId: session.sessionId }); setConfirmClear(false); }}>
              Delete session</button>
            <button type="button" autoFocus onClick={() => setConfirmClear(false)}>Cancel</button>
          </div>
        )}
        {error && <p className="error" role="alert">⚠ {error}</p>}
      </div>
      {session && view !== 'report' && <Summary session={session} rows={rows} assertions={assertionLine(activeProfile, findingSet)} />}
      <nav className="views" aria-label="Views">
        {session && <>
          {ended && <button type="button" aria-pressed={view === 'report'} data-testid="nav-report" onClick={() => { setReportId(null); setView('report'); }}>Report</button>}
          <button type="button" aria-pressed={view === 'timeline'} onClick={() => setView('timeline')}>Timeline</button>
          <button type="button" aria-pressed={view === 'findings'} onClick={() => setView('findings')}>
            Findings ({(findingSet ? findingSet.counts.FAIL + findingSet.counts.INCONCLUSIVE : 0) + techFindings.length})</button>
        </>}
        <button type="button" aria-pressed={view === 'workspace'} data-testid="nav-workspace" onClick={() => setView('workspace')}>API Workspace</button>
        <button type="button" aria-pressed={view === 'perf'} data-testid="nav-perf" onClick={() => setView('perf')}>Performance Lab</button>
        <button type="button" aria-pressed={view === 'suites'} data-testid="nav-suites" onClick={() => { setSuiteOpen(null); setView('suites'); }}>Suites</button>
        <HelpButton className="help-link help-in-nav" section={helpSection}
          title="Opens the illustrated guide for this view in a new tab. Your recording, filters and drafts stay as they are." />
      </nav>
      {view === 'report' && session && ended && <ReportView key={reportId ?? session.sessionId} sessionId={reportId ?? session.sessionId}
        onTimeline={() => { setFilters(noFilters); setView('timeline'); }} onEvidence={showRow} />}
      {view === 'workspace' && <WorkspaceView key={generation.current.n} target={wsTarget} setTarget={setWsTarget} sessionId={sessionId} />}
      {view === 'suites' && <SuitesView openId={suiteOpen} setOpenId={setSuiteOpen} />}
      {view === 'perf' && <PerfLabView key={generation.current.n} captured={samples.filter(e => e.resourceType === 'Fetch' || e.resourceType === 'XHR')} notice={perfNotice} clearNotice={() => setPerfNotice(null)} />}
      {ended && session && (view === 'timeline' || view === 'findings') && (<>
        {webSummary.error && <p className="error" role="alert" data-testid="web-summary-error">Issue summary unavailable: {webSummary.error}</p>}
        {webSummary.summary && <IssueSummaryCard summary={webSummary.summary} title={state === 'interrupted' ? 'Issue summary (capture interrupted)' : 'Issue summary for this session'}
          openLabel={(g, _ref, i) => `Open ${g.kind.startsWith('console') || g.kind === 'uncaught-exception' ? 'console' : 'timeline'} row ${i + 1}`}
          onOpen={showRow} onOpenFindings={() => setView('findings')} />}
        {evidenceMissing && <p className="hint" role="status" data-testid="evidence-missing">That event is no longer in the timeline list (only the latest {RENDER_LIMIT} are drawn). It is still stored.</p>}
        <ExportBar kind="web-session" id={session.sessionId} noun="session" filter={exportFilter} />
      </>)}
      {creating && !editor && <CreateList samples={samples} onPick={createFromSample} close={() => setCreating(false)} />}
      {noMatch && activeProfile && view !== 'workspace' && view !== 'perf' && view !== 'suites' && view !== 'report' && <NoMatch profile={activeProfile} samples={samples} recording={state === 'recording'}
        onPick={() => { setEditor(null); setCreating(true); }}
        onEdit={() => { setCreating(false); setEditor({ profile: activeProfile }); }} />}
      {view === 'timeline' && activeProfile && !noMatch && <VerdictList events={allEvents} profile={activeProfile} />}
      {session && view === 'findings' && (
        <div className="findings-wrap">
          <TechnicalFindings findings={techFindings} events={allEvents} />
          <h2 className="assertion-head"><span className="source source-assertion">Assertion</span> Assertion findings{activeProfile ? ` · ${activeProfile.name}` : ''}</h2>
          {findingSet
            ? <FindingsView set={findingSet} hasProfile />
            : <FindingsView set={{ findings: [], counts: { PASS: 0, FAIL: 0, INCONCLUSIVE: 0 }, checked: 0, skipped: 0 }} hasProfile={false} />}
        </div>
      )}
      {session
        ? <div className="timeline-host" hidden={view !== 'timeline'}>
          <FilterBar rows={rows} filters={filters} setFilters={setFilters} ctx={filterCtx} ignored={ignoredHosts} addIgnored={addIgnored} removeIgnored={removeIgnored} />
          <Timeline rows={visibleRows} total={rows} filtering={isFiltering(filters, filterCtx)} onSample={editFromSample}
            expanded={expanded} onToggleExpanded={() => setExpanded(open => !open)} /></div>
        : loaded && view !== 'workspace' && view !== 'perf' && view !== 'suites' && view !== 'report' && <p className="empty">No session. Events appear here while recording. To validate responses, record once, then use Create profile to pick a JSON request to map.</p>}
      {editor && <ProfileEditor key={editor.profile.id + (editor.sample?.id ?? '')} initial={editor.profile}
        sample={editor.sample} samples={samples} cancel={() => setEditor(null)} save={async profile => {
          await saveProfile(profile);
          setProfiles(await listProfiles());
          setSelected(profile.id);
          setEditor(null);
        }} />}
    </main>
    </SuitesOpenContext.Provider>
    </PerfOpenContext.Provider>
    </WorkspaceOpenContext.Provider>
    </ExtrasProvider>
  );
}

function Detail({ session, target, elapsed, events }: {
  session: SessionMeta | null; target: Target | null; elapsed: number; events: number;
}) {
  const [tabHost, setTabHost] = useState<string | null | undefined>(undefined);
  const sessionTab = session?.tabId;
  useEffect(() => {
    if (sessionTab === undefined) return;
    chrome.tabs.get(sessionTab).then(tab => setTabHost(hostOf(tab.url)), () => setTabHost(null));
  }, [sessionTab, session?.state]);

  if (!session) {
    return (
      <dl className="facts">
        <dt>Tab</dt><dd className="mono">{target ? `#${target.tabId}` : 'none selected'}</dd>
        <dt>Host</dt><dd className="mono">{target?.host ?? 'not an http(s) page'}</dd>
      </dl>
    );
  }
  return (
    <dl className="facts">
      <dt>{session.state === 'recording' ? 'Recording tab' : 'Session tab'}</dt>
      <dd className="mono" data-testid="session-tab">#{session.tabId}{tabHost ? ` · ${tabHost}` : tabHost === null ? ' · closed' : ''}</dd>
      <dt>Session</dt><dd className="mono">{session.sessionId.slice(0, 8)}</dd>
      <dt>Elapsed</dt><dd className="mono" data-testid="elapsed">{duration(elapsed)}</dd>
      <dt>Events seen</dt><dd className="mono" data-testid="event-count">{events}</dd>
      {session.state === 'interrupted' && <>
        <dt>Broke at</dt>
        <dd className="mono">{session.endedAt ? clock(session.endedAt) : '?'} · {session.interruptedReason}</dd>
        <dt>Still viewable</dt>
        <dd>{session.network} network and {session.console} console events captured before the break.</dd>
      </>}
    </dl>
  );
}

const CATEGORY_LABEL: Record<BodyCategory, string> = {
  json: 'JSON read', text: 'text, not inspected (not JSON)', 'unsupported-type': 'not inspected: not JSON',
  empty: 'empty', 'capture-limit': 'capture limitation', 'retrieval-failed': 'retrieval failed',
};
const CATEGORY_SHORT: Record<BodyCategory, string> = {
  json: 'JSON', text: 'text', 'unsupported-type': 'not JSON', empty: 'empty', 'capture-limit': 'capture limit', 'retrieval-failed': 'retrieval failed',
};
const CATEGORY_ORDER: BodyCategory[] = ['json', 'unsupported-type', 'text', 'empty', 'capture-limit', 'retrieval-failed'];

function BodySummary({ rows }: { rows: StoredEvent[] }) {
  const counts = new Map<BodyCategory, number>();
  const reasons = new Map<string, number>();
  for (const { event } of rows) {
    if (event.kind !== 'network') continue;
    const body = bodyAvailability(event);
    counts.set(body.category, (counts.get(body.category) ?? 0) + 1);
    const key = `${body.category}\u0000${body.reason}`;
    reasons.set(key, (reasons.get(key) ?? 0) + 1);
  }
  return (
    <span data-testid="body-summary">
      {CATEGORY_ORDER.filter(category => counts.has(category)).map((category, i) =>
        <span key={category} data-category={category}>{i ? ' · ' : ''}<span className="mono">{counts.get(category)}</span> {CATEGORY_LABEL[category]}</span>)}
      {!counts.size && 'none'}
      <details className="json">
        <summary>Why (reasons)</summary>
        <ul>{[...reasons].map(([key, n]) => { const [category, reason] = key.split('\u0000');
          return <li key={key}><span className="mono">{n}</span> × {CATEGORY_LABEL[category as BodyCategory]}: {reason}</li>; })}</ul>
        <p className="hint">Bodies that are not JSON are not inspected and are not defects.</p>
      </details>
    </span>
  );
}

function Summary({ session, rows, assertions }: { session: SessionMeta; rows: StoredEvent[]; assertions: string }) {
  if (session.state === 'recording') return null;
  const s = summarize(session, rows);
  const classes = Object.entries(s.statusClasses).map(([k, v]) => `${k}: ${v}`).join(', ') || 'none';
  return (
    <section className="summary" aria-label="Session summary">
      <h2>{session.state === 'stopped' ? 'Captured' : 'Captured before the break'}</h2>
      <ul>
        <li><span className="mono">{s.network}</span> network requests (HTTP {classes})</li>
        <li>Response bodies: <BodySummary rows={rows} /></li>
        <li><span className="mono">{s.console}</span> console events (<span className="mono">{s.consoleErrors}</span> errors)</li>
        <li>Hosts: <HostList hosts={s.hosts} /></li>
        <li data-testid="assertion-line">Assertions: {assertions}</li>
      </ul>
    </section>
  );
}

function Timeline({ rows, total, filtering, onSample, expanded, onToggleExpanded }: {
  rows: StoredEvent[]; total: StoredEvent[]; filtering: boolean; onSample: (event: NetworkEvent) => void;
  expanded: boolean; onToggleExpanded: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const [seen, setSeen] = useState(0);
  const shown = rows.slice(-RENDER_LIMIT);
  const requestCount = total.filter(row => row.event.kind === 'network').length;

  // Follow the newest event only while the reader is at the bottom. Never moves focus.
  useLayoutEffect(() => {
    const el = box.current;
    if (el && following) { el.scrollTop = el.scrollHeight; setSeen(rows.length); }
  }, [rows.length, following]);

  const onScroll = () => {
    const el = box.current!;
    setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
  };
  const jump = () => {
    const el = box.current!;
    el.scrollTop = el.scrollHeight;
    setFollowing(true);
  };
  const unseen = Math.max(0, rows.length - seen);
  const toggle = useRef<HTMLButtonElement>(null);

  // Expand / Collapse only resizes the list. Keep the reading position: a follower stays on the newest row,
  // a reader keeps the same scrollTop (the row at the top of the list stays put).
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let height = el.clientHeight;
    const observer = new ResizeObserver(() => {
      if (el.clientHeight === height) return;
      height = el.clientHeight;
      if (el.dataset.following === 'true') el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // A reader keeps their place by anchoring on the row at the top of the list: row heights differ between the two layouts,
  // so keeping the same scrollTop would show a different row.
  const anchor = useRef<{ el: HTMLElement; offset: number } | null>(null);
  const toggleExpanded = () => {
    const el = box.current;
    if (el) {
      const top = el.getBoundingClientRect().top;
      const first = [...el.querySelectorAll<HTMLElement>('ol > li')].find(li => li.getBoundingClientRect().bottom > top + 1);
      anchor.current = first ? { el: first, offset: first.getBoundingClientRect().top - top } : null;
    }
    onToggleExpanded();
  };
  const mounted = useRef(false);
  useLayoutEffect(() => {
    if (!mounted.current) { mounted.current = true; return; }   // only a real Expand / Collapse moves things; mounting must not scroll the panel
    const el = box.current, kept = anchor.current;
    anchor.current = null;
    if (el && following) el.scrollTop = el.scrollHeight;
    else if (el && kept?.el.isConnected) {
      // Same row at the same place; if the row got shorter, keep at least a few pixels of it visible so it stays the top row.
      const offset = Math.max(kept.offset, 6 - kept.el.offsetHeight);
      el.scrollTop += kept.el.getBoundingClientRect().top - el.getBoundingClientRect().top - offset;
    }
    // The header can move after a toggle; keep the toggle itself on screen (focus stays on it).
    toggle.current?.scrollIntoView({ block: 'nearest' });
  }, [expanded]);

  return (
    <section className="timeline-wrap" aria-label="Timeline">
      <div className="timeline-head">
      <h2 data-testid="timeline-count">Timeline:{' '}
        {filtering
          ? <><span className="mono" data-testid="visible-count">{rows.length} of {requestCount}</span> requests shown</>
          : <><span className="mono" data-testid="visible-count">{requestCount}</span> requests</>}
        {' '}<span className="count-note">({total.length} events incl. console/status)</span></h2>
        <button type="button" ref={toggle} className="tl-toggle" data-testid="timeline-expand" aria-expanded={expanded}
          title={expanded ? 'Restore the normal layout' : 'Give the request list more room'} onClick={toggleExpanded}>
          {expanded ? 'Collapse' : 'Expand'}</button>
      </div>
      {filtering && !rows.length && <p className="hint" data-testid="no-visible">No request matches the active filters. Stored evidence is unchanged.</p>}
      {rows.length > shown.length &&
        <p className="hint">Showing the latest {shown.length} of {rows.length}. All stay stored.</p>}
      <div className="timeline" ref={box} onScroll={onScroll} data-following={following}>
        <ol>{shown.map(row => <Row key={row.seq} event={row.event} onSample={onSample} />)}</ol>
      </div>
      {!following &&
        <button type="button" className="jump" onClick={jump}>
          Jump to latest{unseen ? ` (${unseen} new)` : ''}
        </button>}
    </section>
  );
}

function Row({ event, onSample }: { event: CaptureEvent; onSample: (event: NetworkEvent) => void }) {
  if (event.kind === 'capture-status') {
    const text = event.status === 'interrupted'
      ? `Capture interrupted: ${event.reason}`
      : `Capture ${event.status}`;
    return (
      <li className={`marker marker-${event.status}`} data-kind="status">
        <span aria-hidden="true" className="icon">{event.status === 'interrupted' ? '⚠' : event.status === 'started' ? '●' : '■'}</span>
        <span>{text}</span> <span className="mono time">{clock(event.timestamp, true)}</span>
      </li>
    );
  }
  if (event.kind === 'network') {
    return <NetworkRow event={event} onSample={onSample} />;
  }
  return <ConsoleRow event={event} />;
}

function NetworkRow({ event, onSample }: { event: NetworkEvent; onSample: (event: NetworkEvent) => void }) {
  const [open, setOpen] = useState(false);
  const key = subjectKey(event.id, null);
  const marked = !!useContext(ExtrasContext)?.annotations.has(key);
  {
    const frame = event.targetDepth === 0 ? 'main frame' : `iframe, depth ${event.targetDepth}`;
    const httpError = event.status === null || event.status >= 400;
    const body = bodyAvailability(event);
    return (
      <li data-kind="network" data-event-id={event.id} data-frame={event.targetDepth} data-marked={marked || undefined}>
        <details onToggle={event => setOpen(event.currentTarget.open)}>
          <summary>
            {marked && <span className="bad" title="Marked as bug"><span aria-hidden="true">⚑</span> Bug</span>}
            <span className="mono time">{clock(event.timestamp, true)}</span>
            <span className="mono method">{event.method}</span>
            <span className={`mono http ${httpError ? 'http-error' : 'http-neutral'}`} data-testid="http-status">
              {httpError && <span aria-hidden="true">⚠ </span>}{event.status === null ? 'No response' : `HTTP ${event.status}`}
              {httpError && <span className="http-flag"> HTTP error</span>}
            </span>
            <span className="mono dur">{Math.round(event.durationMs)} ms</span>
            <span className={`mono cat cat-${body.category}`} data-testid="body-category" title={body.reason}>{CATEGORY_SHORT[body.category]}</span>
            <span className="mono route">{event.route}</span>
          </summary>
          <dl className="facts">
            <dt>Host</dt><dd className="mono">{event.host}</dd>
            <dt>Frame</dt><dd>{frame}</dd>
            <dt>Type</dt><dd className="mono">{event.mimeType ?? 'unknown'}</dd>
            <dt>Request id</dt><dd><RequestId id={event.id} /></dd>
            <dt>Body</dt>
            <dd>{CATEGORY_LABEL[body.category]}: {body.reason}{event.resourceType ? ` · ${event.resourceType}` : ''}</dd>
          </dl>
          {event.body.status === 'read' && event.body.fields !== null && (
            <details className="json">
              <summary>Response fields (JSON)</summary>
              <pre className="mono">{JSON.stringify(event.body.fields, null, 2)}</pre>
            </details>
          )}
          {open && <>
            <BugControls subject={key} event={event} />
            <CopyReport subject={key} event={event} />
            <WorkspaceOpenContext.Consumer>{open => open && <WorkspaceEntry event={event} open={open} />}</WorkspaceOpenContext.Consumer>
          </>}
        </details>
        {mappable(event) && <button type="button" className="map" onClick={() => onSample(event)}>Map this request</button>}
      </li>
    );
  }
}

function ConsoleRow({ event }: { event: ConsoleEvent }) {
  const error = event.level === 'error';
  return (
    <li data-kind="console" data-event-id={eventKey(event)} data-frame={event.targetDepth}>
      <details>
        <summary>
          <span className="mono time">{clock(event.timestamp, true)}</span>
          <span className="mono method">console</span>
          <span className={`mono status ${error ? 'bad' : 'ok'}`}>
            <span aria-hidden="true">{error ? '✗' : 'i'}</span> {event.level}
          </span>
          <span className="mono route">
            {event.messages.length ? event.messages.join(' ') : '(message text not retained)'}
          </span>
        </summary>
        <dl className="facts">
          <dt>Source</dt><dd className="mono">{event.source}</dd>
          <dt>Frame</dt><dd>{event.targetDepth === 0 ? 'main frame' : `iframe, depth ${event.targetDepth}`}</dd>
        </dl>
      </details>
    </li>
  );
}

const HOSTS_SHOWN = 3;
function HostList({ hosts }: { hosts: string[] }) {
  const [all, setAll] = useState(false);
  if (!hosts.length) return <span className="mono">none</span>;
  const shown = all ? hosts : hosts.slice(0, HOSTS_SHOWN);
  return (
    <span data-testid="hosts">
      <span className="mono wrap">{shown.join(', ')}</span>
      {hosts.length > HOSTS_SHOWN && <>{' '}<button type="button" className="link" aria-expanded={all} onClick={() => setAll(open => !open)}>
        {all ? 'Show fewer' : `Show all ${hosts.length}`}</button></>}
    </span>
  );
}

/** View-only filters. Never touches storage or rules. Third-party and tracking read src/technical classifyRequest(). */
function FilterBar({ rows, filters, setFilters, ctx, ignored, addIgnored, removeIgnored }: {
  rows: StoredEvent[]; filters: Filters; setFilters: (filters: Filters) => void; ctx: FilterContext;
  ignored: string[]; addIgnored: (host: string) => void; removeIgnored: (host: string) => void;
}) {
  const [ignoreDraft, setIgnoreDraft] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const network = useMemo(() => rows.flatMap(row => row.event.kind === 'network' ? [row.event] : []), [rows]);
  const hosts = useMemo(() => [...new Set(network.map(event => event.host))].sort(), [network]);
  const methods = useMemo(() => [...new Set(network.map(event => event.method))].sort(), [network]);
  const active = predicates(filters, ctx);
  const hidden = useMemo(() => hiddenReasons(network, filters, ctx), [network, filters, ctx]);
  const advanced = filters.resourceType || filters.jsonOnly || filters.hideTracking || filters.hideStatic || filters.party || ignored.length;
  if (!rows.length) return null;
  const set = (patch: Partial<Filters>) => setFilters({ ...filters, ...patch });
  return (
    <section className="filter-bar" aria-label="Filter requests">
      <div className="actions">
        <button type="button" aria-pressed={filters.resourceType === 'Fetch/XHR' && filters.hideTracking && filters.hideStatic}
          onClick={() => set(apiTraffic)}>API traffic</button>
        {active.length > 0 && <button type="button" onClick={() => setFilters(noFilters)}>Clear filters</button>}
      </div>
      <label>Search endpoint or host
        <input type="search" value={filters.search} onChange={event => set({ search: event.target.value })} placeholder="e.g. /catalog or localhost" /></label>
      <div className="filter-selects">
        <label>Host<select value={filters.host} onChange={event => set({ host: event.target.value })}>
          <option value="">All hosts</option>{hosts.map(host => <option key={host}>{host}</option>)}</select></label>
        <label>Method<select value={filters.method} onChange={event => set({ method: event.target.value })}>
          <option value="">All methods</option>{methods.map(method => <option key={method}>{method}</option>)}</select></label>
        <label>HTTP status<select value={filters.statusClass} onChange={event => set({ statusClass: event.target.value })}>
          <option value="">All statuses</option>{STATUS_CLASSES.map(name => <option key={name}>{name}</option>)}</select></label>
      </div>
      <details className="more-filters" open={moreOpen || !!advanced} onToggle={event => setMoreOpen(event.currentTarget.open)}>
        <summary>More filters (type, JSON, tracking, static, third-party, ignored hosts)</summary>
        <div className="filter-selects two">
          <label>Resource type<select value={filters.resourceType} onChange={event => set({ resourceType: event.target.value })}>
            <option value="">All types</option>{RESOURCE_TYPES.map(name => <option key={name}>{name}</option>)}</select></label>
          <label>Party<select value={filters.party} onChange={event => set({ party: event.target.value as Filters['party'] })}>
            <option value="">All hosts</option><option value="third">Third-party only</option><option value="first">Same host as tab</option></select></label>
        </div>
        <label className="check"><input type="checkbox" checked={filters.jsonOnly} onChange={event => set({ jsonOnly: event.target.checked })} /> JSON only</label>
        <label className="check"><input type="checkbox" checked={filters.hideTracking} onChange={event => set({ hideTracking: event.target.checked })} /> Hide likely tracking</label>
        <label className="check"><input type="checkbox" checked={filters.hideStatic} onChange={event => set({ hideStatic: event.target.checked })} /> Hide static</label>
        <div className="ignored" data-testid="ignored-hosts">
          <label>Ignored hosts (treated as tracking; saved in this browser)
            <input value={ignoreDraft} onChange={event => setIgnoreDraft(event.target.value)} placeholder="host or host:port"
              onKeyDown={event => { if (event.key === 'Enter') { addIgnored(ignoreDraft); setIgnoreDraft(''); } }} /></label>
          <button type="button" onClick={() => { addIgnored(ignoreDraft); setIgnoreDraft(''); }}>Add ignored host</button>
          {ignored.length === 0 && <p className="hint">No ignored hosts. Nothing is ignored by default.</p>}
          <ul>{ignored.map(host => <li key={host}><span className="mono wrap">{host}</span>{' '}
            <button type="button" className="link" aria-label={`Remove ignored host ${host}`} onClick={() => removeIgnored(host)}>remove</button></li>)}</ul>
        </div>
      </details>
      {active.length > 0 && (
        <p className="active-filters" data-testid="active-filters">
          Active filters:
          {active.map(predicate => <span className="chip" key={predicate.id}>{predicate.label}{' '}
            <button type="button" className="link" aria-label={`Remove filter ${predicate.label}`}
              onClick={() => set({ [predicate.id]: noFilters[predicate.id] } as Partial<Filters>)}>×</button></span>)}
        </p>
      )}
      {active.length > 0 && <p className="hint">Filters only change what is listed. Stored evidence, findings and verdicts are unchanged.</p>}
      {hidden.length > 0 && (
        <details className="hidden-reasons" data-testid="hidden-reasons">
          <summary>Why were {hidden.length} request{hidden.length === 1 ? '' : 's'} hidden? (tracking, static)</summary>
          <ul>{hidden.slice(0, 30).map(({ event, reason }) => <li key={event.id}>
            <span className="mono wrap">{event.method} {event.host}{event.route}</span> · {reason}</li>)}</ul>
        </details>
      )}
    </section>
  );
}
