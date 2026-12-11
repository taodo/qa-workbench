import { exportPerfRun, exportWebSession, toMarkdown } from '../export/index.js';
import { addSentRequest, importJmeterCsv, importK6Csv, scenarioFromRequests, toJmx, toK6 } from '../perf/index.js';
import type { Scenario } from '../perf/types.js';
import { code } from '../report/index.js';
import { runner, runnerCommands } from '../runner/routes.js';
import type { LocalRunInfo } from '../runner/types.js';
import { summarizePerfRun, summarizeWebSession } from '../summary/index.js';
import type { ExportScope } from '../summary/types.js';
import { suiteCommands, suiteRoute } from '../suite/routes.js';
import { deleteScenario, getPerfRun, getScenario, listPerfRuns, listScenarios, savePerfRun, saveScenario } from '../store/index.js';
import { Recorder } from '../capture/recorder.js';
import { requestRoute } from '../normalize/index.js';
import { redactText } from '../shared/masking.js';
import { findings, planFinding, readWebSession } from '../investigate/plan.js';
import { sessionReport } from '../investigate/report.js';
import { runInvestigation } from '../investigate/run.js';
import type { InvestigateCommand, PanelIntent, RecordingStatus, UiCommand } from '../investigate/types.js';
import type { CaptureCommand, CaptureNotification, CaptureReply } from '../shared/events.js';
import { clearSession, closeOrphanedSession, listEvents, getCurrentSession, listInvestigations, recordEvent,
  getRequestDetail, listSavedRequests, getSavedRequest, saveRequest, deleteSavedRequest } from '../store/index.js';
import { getOriginInfo, sendRequest } from '../workspace/send.js';
import type { RequestDraft, WorkspaceCommand, WorkspaceReply } from '../workspace/types.js';
import type { ScreenshotCommand, ScreenshotReply } from '../store/index.js';
import { getMode, setMode, showRecording, toolbarReady } from './toolbar.js';

/** Panel-only command: delete a session's stored data. Not part of the frozen capture contract. */
interface ClearCommand { type: 'session.clear'; sessionId: string }

let recorder: Recorder | undefined;
let busy = false;
let recording = false;
let activeSessionId: string | undefined;
let finishing: string | undefined;

let intentQueue: Promise<unknown> = Promise.resolve();
function withIntent<T>(operation: () => Promise<T>): Promise<T> {
  const next = intentQueue.then(operation);
  intentQueue = next.catch(() => {});
  return next;
}

// Events are persisted in emit order. Reply to commands only after the queue drains.
let persisted: Promise<unknown> = Promise.resolve();
const flush = () => persisted;

// A worker restart loses the in-memory recorder: close the orphaned session first.
const ready = closeOrphanedSession().then(tabId => {
  if (tabId !== null) return chrome.debugger.detach({ tabId }).catch(() => {});
}).catch(error => console.error('Session recovery failed', error));

async function tabInfo(tabId: number) {
  // Debugger attach reports inaccessible tabs. Missing display metadata need not block capture.
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const title = tab?.title ? redactText(tab.title.replace(/\s+/g, ' ')).slice(0, 160) : undefined;
  const route = requestRoute(tab?.url ?? '');
  return {
    ...(title ? { title } : {}),
    ...(route ? { host: route.host, url: new URL(tab!.url!).protocol + '//' + route.host + route.route } : {}),
  };
}

async function status(): Promise<RecordingStatus> {
  const session = await getCurrentSession();
  if (!session) return { recording: false };
  return {
    recording: recording && activeSessionId === session.sessionId,
    sessionId: session.sessionId, tabId: session.tabId, startedAt: session.startedAt,
    tabTitle: session.tab?.title, host: session.tab?.host,
    finishing: finishing === session.sessionId,
  };
}

async function snapshot(): Promise<CaptureReply> {
  if (recorder) return { ok: true, events: recorder.events };
  const session = await getCurrentSession();
  return { ok: true, events: session ? (await listEvents(session.sessionId)).map(row => row.event) : [] };
}

/**
 * QA-initiated screenshot of the tab the current session is bound to (never another tab). While
 * recording, the recorder's debugger attachment is reused; otherwise the worker attaches only for
 * the capture and detaches again. No extra manifest permission: it uses the existing `debugger`.
 */
async function screenshot(message: ScreenshotCommand): Promise<ScreenshotReply> {
  const session = await getCurrentSession();
  if (!session || session.sessionId !== message.sessionId) return { ok: false, error: 'No such session' };
  if (busy) return { ok: false, error: 'Capture transition in progress' };
  busy = true;
  const debuggee = { tabId: session.tabId };
  let attached = false;
  try {
    await chrome.tabs.get(session.tabId);
    if (!(recording && session.state === 'recording')) {
      await chrome.debugger.attach(debuggee, '1.3');
      attached = true;
    }
    const shot = await chrome.debugger.sendCommand(debuggee, 'Page.captureScreenshot', { format: 'png' }) as { data: string };
    return { ok: true, png: shot.data };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Screenshot failed';
    return { ok: false, error: /No tab with given id|Cannot access/.test(reason) ? 'The recorded tab is not available.' : reason };
  } finally {
    if (attached) await chrome.debugger.detach(debuggee).catch(() => {});
    busy = false;
  }
}

type StopCommand = Extract<UiCommand, { type: 'ui.stop' }>;

async function command(message: CaptureCommand | ClearCommand | StopCommand): Promise<CaptureReply> {
  await ready;
  if (message.type === 'capture.snapshot') { await flush(); return snapshot(); }
  if (message.type === 'ui.stop' && (!recording || activeSessionId !== message.sessionId)) {
    return { ok: false, error: 'This session is no longer recording.' };
  }
  if (busy) return { ok: false, error: 'Capture transition in progress' };
  if (message.type === 'session.clear' && recording) {
    return { ok: false, error: 'Stop capture before clearing the session' };
  }
  if (message.type === 'capture.start' && recording) {
    return { ok: false, error: 'Capture already running' };
  }
  busy = true;
  try {
    if (message.type === 'session.clear') {
      await flush();
      await clearSession(message.sessionId);
      // The working perf scenario belongs to the session that built it; results history stays.
      await deleteScenario('default');
      for (const scenario of await listScenarios()) if (scenario.sessionId === message.sessionId) await deleteScenario(scenario.id);
      if (recorder?.events.some(event => event.sessionId === message.sessionId)) recorder = undefined;
      return { ok: true, events: [] };
    }
    if (message.type === 'capture.start') {
      if (!Number.isInteger(message.tabId) || message.tabId < 0) {
        return { ok: false, error: 'Select a valid tab' };
      }
      const tab = await tabInfo(message.tabId);
      const previous = recorder;
      recorder = new Recorder(message.tabId, message.options ?? {}, (event, detail) => {
        const started = event.kind === 'capture-status' && event.status === 'started';
        if (event.kind === 'capture-status') {
          recording = started;
          activeSessionId = started ? event.sessionId : undefined;
          void showRecording({ recording, tabTitle: tab.title, host: tab.host });
        }
        persisted = persisted.then(() => recordEvent(event, detail, started ? tab : undefined))
          .catch(error => console.error('Persisting event failed', error));
        const notification: CaptureNotification = { type: 'capture.event', event };
        void chrome.runtime.sendMessage(notification).catch(() => {});
      });
      try {
        await recorder.start();
      } catch (error) {
        recorder = previous;
        throw error;
      }
    } else if (recording && activeSessionId) {
      finishing = activeSessionId;
      const intent: PanelIntent = { view: 'report', sessionId: activeSessionId, at: Date.now() };
      await withIntent(() => chrome.storage.session.set({ panelIntent: intent }))
        .catch(error => console.error('Session report intent failed', error));
      await recorder?.stop();
    }
    await flush();
    return { ok: true, events: recorder?.events ?? [] };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Capture command failed' };
  } finally {
    finishing = undefined;
    busy = false;
  }
}

const uiCommands = new Set<UiCommand['type']>([
  'ui.getMode', 'ui.setMode', 'ui.status', 'ui.start', 'ui.stop', 'ui.clear', 'ui.takeIntent',
]);

async function ui(message: UiCommand) {
  try {
    await ready;
    await toolbarReady;
    switch (message.type) {
      case 'ui.getMode': return { ok: true, mode: getMode() };
      case 'ui.setMode':
        if (message.mode !== 'full' && message.mode !== 'lite') return { ok: false, error: 'Select Full or Lite mode.' };
        await setMode(message.mode);
        return { ok: true, mode: getMode() };
      case 'ui.status': return { ok: true, status: await status() };
      case 'ui.start': return command({ type: 'capture.start', tabId: message.tabId });
      case 'ui.stop': return command(message);
      case 'ui.clear': return command({ type: 'session.clear', sessionId: message.sessionId });
      case 'ui.takeIntent': return await withIntent(async () => {
        const { panelIntent } = await chrome.storage.session.get('panelIntent') as { panelIntent?: PanelIntent };
        if (!panelIntent) return { ok: true, intent: null };
        await chrome.storage.session.remove('panelIntent');
        const session = await getCurrentSession();
        return { ok: true, intent: session?.sessionId === panelIntent.sessionId ? panelIntent : null };
      });
    }
  } catch {
    return { ok: false, error: 'The Workbench UI command could not be completed.' };
  }
}

const workspaceCommands = new Set<WorkspaceCommand['type']>([
  'workspace.getDetail', 'workspace.originInfo', 'workspace.send', 'workspace.listSaved',
  'workspace.getSaved', 'workspace.createSaved', 'workspace.updateSaved', 'workspace.deleteSaved',
]);

async function workspace(message: WorkspaceCommand): Promise<WorkspaceReply> {
  try {
    await ready;
    switch (message.type) {
      case 'workspace.getDetail':
        await flush();
        return { ok: true, detail: await getRequestDetail(message.eventId) };
      case 'workspace.originInfo': {
        try {
          return { ok: true, info: await getOriginInfo(message.url) };
        } catch {
          return { ok: false, error: 'Enter a valid HTTP(S) URL and check origin access.' };
        }
      }
      case 'workspace.send':
        return { ok: true, result: await sendRequest(message) };
      case 'workspace.listSaved':
        return { ok: true, requests: await listSavedRequests() };
      case 'workspace.getSaved':
        return { ok: true, request: await getSavedRequest(message.id) };
      case 'workspace.createSaved':
      case 'workspace.updateSaved': {
        if (!message.name.trim()) return { ok: false, error: 'Enter a name for the saved request.' };
        if (message.type === 'workspace.updateSaved' && !message.id) {
          return { ok: false, error: 'Select a saved request to update.' };
        }
        return { ok: true, request: await saveRequest(message.name, message.draft,
          message.type === 'workspace.updateSaved' ? message.id : undefined) };
      }
      case 'workspace.deleteSaved':
        return { ok: true, deleted: await deleteSavedRequest(message.id) };
    }
  } catch {
    return { ok: false, error: 'The API Workspace command could not be completed.' };
  }
}

type PerfCommand =
  | { type: 'perf.getScenario'; id?: string }
  | { type: 'perf.buildScenario'; requests: ({ kind: 'saved'; id: string } | { kind: 'captured'; id: string })[]; name?: string }
  | { type: 'perf.saveScenario'; scenario: Scenario }
  | { type: 'perf.addSentRequest'; draft: RequestDraft; sourceEventId?: string; mode: 'new' | 'append' }
  | { type: 'perf.exportPlan'; scenario: Scenario; engine: 'jmeter' | 'k6' }
  | { type: 'perf.importResult'; engine: 'jmeter' | 'k6'; fileName: string; text: string; scenarioId?: string }
  | { type: 'perf.latestRun' }
  | { type: 'summary.web'; sessionId: string }
  | { type: 'summary.run'; runId: string }
  | { type: 'export.document'; kind: 'web-session' | 'performance-run'; id: string;
      format: 'json' | 'markdown'; scope?: ExportScope; visibleEventIds?: string[] };

const perfCommands = new Set<PerfCommand['type']>([
  'perf.getScenario', 'perf.buildScenario', 'perf.saveScenario', 'perf.addSentRequest', 'perf.exportPlan', 'perf.importResult',
  'perf.latestRun', 'summary.web', 'summary.run', 'export.document',
]);

async function webSession(id: string) {
  await flush();
  return readWebSession(id);
}

const investigateCommands = new Set<InvestigateCommand['type']>([
  'report.get', 'investigate.plan', 'investigate.run', 'investigate.list',
]);

async function investigate(message: InvestigateCommand) {
  try {
    await ready;
    await flush();
    switch (message.type) {
      case 'report.get': return { ok: true, report: await sessionReport(message.sessionId) };
      case 'investigate.plan': {
        const context = findings(await readWebSession(message.sessionId));
        return { ok: true, plan: (await planFinding(context, message.groupKey)).plan };
      }
      case 'investigate.run': return { ok: true, result: await runInvestigation(message) };
      case 'investigate.list': return { ok: true, results: await listInvestigations(message.sessionId) };
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'The investigation command could not be completed.' };
  }
}

async function importedRun(id: string) {
  const run = await getPerfRun(id);
  if (!run) throw new Error('The performance run is no longer available.');
  return run;
}

function localRunMarkdown(local: LocalRunInfo): string {
  return ['', '## Local execution', '', '- Engine version ' + code(local.engineVersion),
    '- Outcome ' + code(local.outcome), '- Partial result ' + (local.partial ? 'yes' : 'no'),
    '- Exit code ' + (local.exitCode ?? 'unavailable'),
    '- Started ' + code(new Date(local.startedAt).toISOString()),
    '- Ended ' + code(new Date(local.endedAt).toISOString()),
    ...local.targets.map(target => '- Target ' + code(target)), ''].join('\n');
}

/** A working scenario built in an earlier session is dropped instead of being shown or extended. */
async function sessionScenario(id: string): Promise<Scenario | null> {
  const scenario = await getScenario(id);
  if (!scenario?.sessionId) return scenario;
  if (scenario.sessionId === (await getCurrentSession())?.sessionId) return scenario;
  await deleteScenario(id);
  return null;
}

async function saveSessionScenario(input: Scenario): Promise<Scenario> {
  const current = (await getCurrentSession())?.sessionId;
  const stored = await sessionScenario(input.id);
  const owner = stored?.sessionId ?? input.sessionId ?? current;
  if (owner && owner !== current) throw new Error('This scenario belongs to an earlier session. Start again from a request in this session.');
  return saveScenario(owner ? { ...input, sessionId: owner } : input);
}

let sentEdits: Promise<unknown> = Promise.resolve();
function saveSentRequest(message: Extract<PerfCommand, { type: 'perf.addSentRequest' }>) {
  const operation = sentEdits.then(async () => {
    const existing = await sessionScenario('default');
    return saveSessionScenario(addSentRequest(existing, message.draft, message.mode, message.sourceEventId));
  });
  sentEdits = operation.catch(() => {});
  return operation;
}

async function perf(message: PerfCommand) {
  try {
    await ready;
    switch (message.type) {
      case 'perf.getScenario': return { ok: true, scenario: await sessionScenario(message.id ?? 'default') };
      case 'perf.buildScenario': {
        await flush();
        const requests = await Promise.all(message.requests.map(request =>
          request.kind === 'saved' ? getSavedRequest(request.id) : getRequestDetail(request.id)));
        if (requests.some(request => request === null)) throw new Error('A selected request is no longer available.');
        return { ok: true, scenario: scenarioFromRequests(requests.filter(request => request !== null), message.name) };
      }
      case 'perf.saveScenario': return { ok: true, scenario: await saveSessionScenario(message.scenario) };
      case 'perf.addSentRequest': return { ok: true, scenario: await saveSentRequest(message) };
      case 'perf.exportPlan': return { ok: true, plan: (message.engine === 'jmeter' ? toJmx : toK6)(message.scenario) };
      case 'perf.importResult': {
        const scenario = message.scenarioId ? await sessionScenario(message.scenarioId) : null;
        const result = (message.engine === 'jmeter' ? importJmeterCsv : importK6Csv)(message.text, {
          fileName: message.fileName, scenario: scenario ?? undefined,
        });
        if (result.ok) await savePerfRun(result.run);
        return { ok: true, result };
      }
      case 'perf.latestRun': {
        const runs = await listPerfRuns();
        let latest = null;
        for (const run of runs) if (!latest || latest.importedAt <= run.importedAt) latest = run;
        return { ok: true, run: latest };
      }
      case 'summary.web': {
        const { events, profile } = await webSession(message.sessionId);
        return { ok: true, summary: summarizeWebSession(events, profile, message.sessionId) };
      }
      case 'summary.run': return { ok: true, summary: summarizePerfRun(await importedRun(message.runId)) };
      case 'export.document': {
        const options = { scope: message.scope, sessionId: message.id };
        const run = message.kind === 'performance-run' ? await importedRun(message.id) : null;
        const doc = run ? exportPerfRun(run, options)
          : await webSession(message.id).then(({ events, profile }) => exportWebSession(events, profile, options));
        const local = run?.local;
        if (local) doc.context.local = local;
        const markdown = message.format === 'markdown';
        const safeId = doc.id.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 12);
        return { ok: true, file: { text: markdown ? toMarkdown(doc) + (local ? localRunMarkdown(local) : '') : JSON.stringify(doc, null, 2) + '\n',
          fileName: doc.kind + '-' + safeId + (markdown ? '.md' : '.json'),
          mime: markdown ? 'text/markdown' : 'application/json' } };
      }
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'The Performance Lab command could not be completed.' };
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id === chrome.runtime.id && uiCommands.has(message?.type)) {
    void ui(message).then(respond);
    return true;
  }
  if (sender.id === chrome.runtime.id && investigateCommands.has(message?.type)) {
    void investigate(message).then(respond);
    return true;
  }
  if (sender.id === chrome.runtime.id && suiteCommands.has(message?.type)) {
    void suiteRoute(message).then(respond);
    return true;
  }
  if (sender.id === chrome.runtime.id && runnerCommands.has(message?.type)) {
    void runner(message).then(respond);
    return true;
  }
  if (sender.id === chrome.runtime.id && perfCommands.has(message?.type)) {
    void perf(message).then(respond);
    return true;
  }
  if (sender.id === chrome.runtime.id && workspaceCommands.has(message?.type)) {
    void workspace(message).then(respond);
    return true;
  }
  if (sender.id === chrome.runtime.id && message?.type === 'screenshot.capture') {
    void ready.then(() => screenshot(message)).then(respond);
    return true;
  }
  if (sender.id !== chrome.runtime.id ||
      !['capture.start', 'capture.stop', 'capture.snapshot', 'session.clear'].includes(message?.type)) return;
  void command(message).then(respond);
  return true;
});
