import http from 'node:http';
import { once } from 'node:events';

export const secrets = ['FIXTURE_M2_TOKEN_D4E7', 'FIXTURE_M2_UNMAPPED_B12F'];
const cases = [
  { key: 1, scenario: 'correct', outcomes: ['PASS', 'PASS', 'PASS'] },
  { key: 2, scenario: 'wrong type', outcomes: ['FAIL', 'PASS', 'PASS'] },
  { key: 3, scenario: 'missing field', outcomes: ['FAIL', 'FAIL', 'PASS'] },
  { key: 4, scenario: 'missing counterpart', outcomes: ['PASS', 'PASS', 'INCONCLUSIVE'] },
  { key: 5, scenario: 'unreadable', outcomes: ['INCONCLUSIVE', 'INCONCLUSIVE', 'INCONCLUSIVE'] },
  { key: 6, scenario: 'ambiguous counterpart', outcomes: ['PASS', 'PASS', 'INCONCLUSIVE'] },
  { key: 7, scenario: 'comparison mismatch', outcomes: ['PASS', 'PASS', 'FAIL'] },
];
export const flows = [
  { name: 'Fixture inventory', hostname: 'localhost', route: '/catalog/v1.2.3/list',
    normalized: '/catalog/:redacted/list', counterpart: '/ledger/check', array: 'products',
    link: 'batch', value: 'reported', otherLink: 'origin', otherValue: 'quantity' },
  { name: 'Fixture reservations', hostname: '127.0.0.1', route: '/reservations/32/manifest',
    normalized: '/reservations/32/manifest', pattern: '/reservations/:group/manifest',
    counterpart: '/allocations/summary', array: 'seats', link: 'group',
    value: 'available', otherLink: 'booking', otherValue: 'allocation' },
];
export const expected = cases.map(({ scenario, outcomes }) => ({ scenario, outcomes }));

/** `ports` (optional, one per flow) pins the listening ports; the tests leave it unset (random ports). */
export async function assertionsFixture({ ports = [] } = {}) {
  const requests = [];
  const servers = await Promise.all(flows.map(async (flow, index) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://fixture.invalid');
      if (url.pathname === '/') {
        res.setHeader('Content-Type', 'text/html');
        res.end(makePage(flow));
        return;
      }
      const key = Number(url.searchParams.get('key'));
      const fixtureCase = cases.find(item => item.key === key);
      const counterpart = url.pathname === flow.counterpart;
      const unreadable = url.pathname === flow.route && key === 5;
      requests.push({ flow: flow.name, phase: url.searchParams.get('phase'),
        route: counterpart ? flow.counterpart : url.pathname === flow.route ? flow.normalized : url.pathname,
        key, scenario: fixtureCase?.scenario ?? 'outside profile', status: 200 });
      res.setHeader('Content-Type', unreadable ? 'application/octet-stream' : 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      if (unreadable) {
        res.end(Buffer.from([0, 1, 2]));
        return;
      }
      const payload = { authToken: secrets[0], unrelatedDetail: secrets[1] };
      if (counterpart) {
        Object.assign(payload, { [flow.otherLink]: key, [flow.otherValue]: key === 7 ? 8 : 12 });
      } else if (url.pathname === flow.route) {
        Object.assign(payload, { [flow.link]: key, [flow.value]: 12 });
        if (key !== 3) payload[flow.array] = key === 2 ? 'wrong field type' : [11, 12];
      }
      res.end(JSON.stringify(payload));
    });
    server.listen(ports[index] ?? 0);
    try { await once(server, 'listening'); } catch (error) {
      if (error.code === 'EADDRINUSE') throw new Error(`Port ${ports[index]} for ${flow.name} is already in use. Stop the other process or set QAW_FIXTURE_PORT_${'AB'[index]} to a free port.`);
      throw error;
    }
    return server;
  }));
  return {
    urls: servers.map((server, i) => `http://${flows[i].hostname}:${server.address().port}/`),
    requests,
    close: () => Promise.all(servers.map(server => new Promise(resolve => server.close(resolve)))),
  };
}

function makePage(flow) {
  return `<!doctype html><title>${flow.name}</title><h1>${flow.name}</h1>
<p>Synthetic fixture data (fixture)</p>
<p>
<button id="fx-sample" onclick="fxRun(this, sampleFixture)">1. Sample (fixture)</button>
<button id="fx-run" onclick="fxRun(this, runFixture)">2. Run fixture</button>
<button id="fx-after" onclick="fxRun(this, afterStop)">3. After Stop (fixture)</button>
</p>
<p id="fx-status" role="status">Ready</p>
<script>
const { route, counterpart } = ${JSON.stringify(flow)};
async function request(path, key, phase) {
  const response = await fetch(path + '?key=' + key + '&phase=' + phase);
  await response.arrayBuffer();
}
window.sampleFixture = async () => {
  await request(route, 1, 'sample');
  await request(counterpart, 1, 'sample');
};
window.runFixture = async () => {
  for (const key of [1, 2, 3, 4, 5, 6, 7]) {
    await request(route, key, 'active');
    if (![4, 5].includes(key)) await request(counterpart, key, 'active');
    if (key === 6) await request(counterpart, key, 'active');
  }
  await request('/outside', 0, 'active');
};
window.afterStop = () => request(route, 1, 'after-stop');
window.fxRun = async (button, fn) => {
  const status = document.getElementById('fx-status');
  button.disabled = true; status.textContent = 'Running ' + button.textContent + '...';
  try { await fn(); status.textContent = 'Done: ' + button.textContent; }
  catch (error) { status.textContent = 'Failed: ' + error.message; }
  button.disabled = false;
};
</script>`;
}
