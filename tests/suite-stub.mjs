// Worker stubs for the suite UI tests: `workspace.*` + `suite.*` replies, installed with addInitScript.
// The stub lives only in tests; production code has no stub. Mirrors the contract in src/suite/types.ts.
export const suiteStubScript = base => `(() => {
  const BASE = ${JSON.stringify(base)};
  const part = (status, extra = {}) => ({ status, truncated: false, ...extra });
  const jbody = text => ({ format: 'json', contentType: 'application/json', text });
  const stub = window.__stub = {
    calls: [], suites: [], runs: [], details: {}, saved: [], nextSend: null, perm: [], granted: true, n: 1,
    outcomes: {}, stepDelay: 0, stopFlag: {}, runDelay: 0, baselineOrder: [],
  };
  const now = () => Date.now();
  const ev = (status, text) => ({ status, durationMs: 21, headers: [{ name: 'content-type', value: 'application/json' }, { name: 'authorization', value: '[REDACTED]' }],
    body: { format: 'json', contentType: 'application/json', text, truncated: false } });
  const verdictFor = (check, outcome) => {
    const bad = outcome === 'fail';
    if (check.kind === 'status') return { checkId: check.id, label: check.label, checkFingerprint: JSON.stringify(['s', check.values]), verdict: 'PASS', expected: check.values[0], actual: check.values[0], reason: 'HTTP ' + check.values[0] };
    if (bad) return { checkId: check.id, label: check.label, checkFingerprint: JSON.stringify(['t', check.path, check.type]), verdict: 'FAIL', expected: check.type, actual: check.type === 'array' ? 'object' : 'array', reason: 'Expected a list, received an object. HTTP 200.' };
    if (outcome === 'inconclusive') return { checkId: check.id, label: check.label, checkFingerprint: JSON.stringify(['t', check.path, check.type]), verdict: 'INCONCLUSIVE', expected: check.type, actual: null, reason: 'The body could not be read as JSON.' };
    return { checkId: check.id, label: check.label, checkFingerprint: JSON.stringify(['t', check.path, check.type]), verdict: 'PASS', expected: check.type, actual: check.type, reason: '' };
  };
  const fp = d => JSON.stringify([d.method, d.url, d.query, d.headers, d.body]);
  const stepResult = (step, outcome) => {
    const display = { method: step.draft.method, url: step.draft.url.replace(/{{redacted:([^}]+)}}/g, '[masked: $1]') };
    if (outcome === 'blocked') return { stepId: step.id, name: step.name, requestFingerprint: fp(step.draft), display, state: 'blocked', error: { kind: 'missing-secret', message: 'Not sent: a masked value was not filled.' }, checks: step.checks.map(c => ({ checkId: c.id, label: c.label, checkFingerprint: '', verdict: 'NOT_RUN', expected: null, actual: null, reason: 'Not evaluated' })), evidence: null };
    const checks = step.checks.map(c => verdictFor(c, outcome));
    const state = checks.some(c => c.verdict === 'FAIL') ? 'failed' : checks.some(c => c.verdict === 'INCONCLUSIVE') ? 'inconclusive' : 'passed';
    const text = outcome === 'fail' ? '{"error":"not a list","token":"[REDACTED]"}' : '[{"id":1,"title":"Intro"}]';
    return { stepId: step.id, name: step.name, requestFingerprint: fp(step.draft), display, state, http: { status: 200, durationMs: 21 }, checks, evidence: ev(200, text) };
  };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const compare = (suite, cur) => {
    const base = stub.runs.find(r => r.id === suite.baseline.runId);
    const items = [];
    for (const s of cur.steps) {
      const b = base.steps.find(x => x.stepId === s.stepId);
      if (!b) { for (const c of s.checks) items.push({ stepId: s.stepId, stepName: s.name, checkId: c.checkId, checkLabel: c.label, label: 'added', baseline: null, current: c }); continue; }
      for (const c of s.checks) {
        const bc = b.checks.find(x => x.checkId === c.checkId);
        const base = { stepId: s.stepId, stepName: s.name, checkId: c.checkId, checkLabel: c.label, baseline: bc ?? null, current: c };
        if (!bc) items.push({ ...base, label: 'added' });
        else if (b.requestFingerprint !== s.requestFingerprint) items.push({ ...base, label: 'changed', reason: 'Request changed since the baseline' });
        else if (bc.checkFingerprint !== c.checkFingerprint) items.push({ ...base, label: 'changed', reason: 'Check changed since the baseline' });
        else if (!['PASS', 'FAIL'].includes(c.verdict) || !['PASS', 'FAIL'].includes(bc.verdict)) items.push({ ...base, label: 'not-compared', reason: s.state === 'not-run' ? 'Not run: the run was stopped' : 'No PASS or FAIL verdict on one side' });
        else items.push({ ...base, label: bc.verdict === c.verdict ? (c.verdict === 'PASS' ? 'unchanged' : 'still-failing') : c.verdict === 'FAIL' ? 'new-failure' : 'fixed' });
      }
    }
    for (const b of base.steps) if (!cur.steps.find(x => x.stepId === b.stepId)) for (const c of b.checks) items.push({ stepId: b.stepId, stepName: b.name, checkId: c.checkId, checkLabel: c.label, label: 'removed', baseline: c, current: null });
    const counts = Object.fromEntries(['new-failure','still-failing','fixed','unchanged','changed','added','removed','not-compared'].map(k => [k, items.filter(i => i.label === k).length]));
    const names = { 'new-failure': 'new failure', 'still-failing': 'still failing', fixed: 'fixed', changed: 'changed', added: 'added', removed: 'removed', 'not-compared': 'not compared' };
    const parts = Object.keys(names).filter(k => counts[k]).map(k => counts[k] + ' ' + names[k] + (k === 'new-failure' && counts[k] > 1 ? 's' : ''));
    const first = items.find(i => i.label === 'new-failure');
    const headline = parts.length ? parts.join(' · ') + (first ? ' · ' + first.stepName : '') : 'Matches baseline · No new failures';
    return { suiteId: suite.id, baselineRunId: base.id, baselineAt: suite.baseline.setAt, currentRunId: cur.id, items, counts, headline };
  };
  const handle = async m => {
    stub.calls.push(JSON.parse(JSON.stringify(m)));
    switch (m.type) {
      case 'workspace.getDetail': return { ok: true, detail: stub.details[m.eventId] ?? null };
      case 'workspace.originInfo': { const u = new URL(m.url.replace(/{{redacted:[^}]+}}/g, 'x')); return { ok: true, info: { origin: u.origin, permissionPattern: u.origin + '/*', granted: stub.granted } }; }
      case 'workspace.send': return { ok: true, result: stub.nextSend };
      case 'workspace.listSaved': return { ok: true, requests: stub.saved };
      case 'workspace.getSaved': return { ok: true, request: stub.saved.find(r => r.id === m.id) ?? null };
      case 'workspace.createSaved': { const r = { id: 'sv' + stub.n++, name: m.name, draft: m.draft, createdAt: 1, updatedAt: 1 }; stub.saved.push(r); return { ok: true, request: r }; }
      case 'suite.list': return { ok: true, suites: structuredClone(stub.suites) };
      case 'suite.get': return { ok: true, suite: structuredClone(stub.suites.find(s => s.id === m.id) ?? null) };
      case 'suite.save': { const i = stub.suites.findIndex(s => s.id === m.suite.id); const s = structuredClone(m.suite); if (i < 0) stub.suites.push(s); else stub.suites[i] = s; return { ok: true, suite: structuredClone(s) }; }
      case 'suite.delete': stub.suites = stub.suites.filter(s => s.id !== m.id); return { ok: true, deleted: true };
      case 'suite.listRuns': return { ok: true, runs: structuredClone(stub.runs.filter(r => r.suiteId === m.suiteId)) };
      case 'suite.getRun': return { ok: true, run: structuredClone(stub.runs.find(r => r.id === m.runId) ?? null) };
      case 'suite.stop': { stub.stopFlag[m.runId] = true; await sleep(30); const r = stub.runs.find(x => x.id === m.runId); return { ok: true, run: structuredClone(r) }; }
      case 'suite.run': {
        const dup = stub.runs.find(r => r.requestId === m.requestId);
        if (dup) return { ok: true, run: structuredClone(dup) };
        const suite = stub.suites.find(s => s.id === m.suiteId);
        const run = { id: 'run' + stub.n++, suiteId: suite.id, suiteName: suite.name, requestId: m.requestId, startedAt: now(), state: 'running',
          steps: suite.steps.map(s => ({ stepId: s.id, name: s.name, requestFingerprint: fp(s.draft), display: { method: s.draft.method, url: s.draft.url }, state: 'not-run', checks: [], evidence: null })) };
        stub.runs.push(run);
        if (stub.runDelay) await sleep(stub.runDelay);
        for (let i = 0; i < suite.steps.length; i++) {
          if (stub.stopFlag[run.id]) break;
          if (stub.stepDelay) await sleep(stub.stepDelay);
          if (stub.stopFlag[run.id]) break;
          run.steps[i] = stepResult(suite.steps[i], stub.outcomes[suite.steps[i].name] ?? 'pass');
        }
        run.state = stub.stopFlag[run.id] ? 'stopped' : 'completed'; run.endedAt = now();
        return { ok: true, run: structuredClone(run) };
      }
      case 'suite.setBaseline': { const s = stub.suites.find(x => x.id === m.suiteId); s.baseline = { runId: m.runId, setAt: now() }; return { ok: true, suite: structuredClone(s) }; }
      case 'suite.compare': {
        const s = stub.suites.find(x => x.id === m.suiteId); const cur = stub.runs.find(r => r.id === m.runId);
        if (!s?.baseline || s.baseline.runId === m.runId) return { ok: true, comparison: null };
        return { ok: true, comparison: compare(s, cur) };
      }
    }
  };
  const real = chrome.runtime.sendMessage.bind(chrome.runtime);
  chrome.runtime.sendMessage = (m, ...rest) => m && typeof m.type === 'string' && (m.type.startsWith('workspace.') || m.type.startsWith('suite.')) ? handle(m) : real(m, ...rest);
  chrome.permissions.request = async req => { stub.perm.push(req); stub.granted = true; return true; };
})();`;

export const mkDetail = ({ eventId, method = 'GET', url, query = [], status = 200, body = '[]', cookie = false }) => {
  const part = (status, extra = {}) => ({ status, truncated: false, ...extra });
  return {
    eventId, sessionId: 's1', method,
    url: part('captured', { value: url }), query: part('captured', { value: query }),
    headers: part('redacted', { value: [{ name: 'accept', value: 'application/json' }, ...(cookie ? [{ name: 'cookie', value: '{{redacted:cookie}}' }] : [])] }),
    body: part('unsupported', { contentType: 'none' }),
    response: { status, durationMs: 30, headers: part('captured', { value: [{ name: 'content-type', value: 'application/json' }] }),
      body: part('captured', { value: { format: 'json', contentType: 'application/json', text: body } }) },
  };
};
