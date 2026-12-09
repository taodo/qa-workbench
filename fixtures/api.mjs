import http from 'node:http';
import { once } from 'node:events';

// Synthetic credentials for a labelled local fixture only.
export const fixtureSecrets = {
  header: 'FixtureHeader219_Secret', query: 'FixtureQuery438_Secret',
  request: 'FixtureRequest654_Secret', response: 'FixtureResponse872_Secret',
  replay: 'FixtureReplay991_Secret',
};

export const apiFlows = [
  { name: 'Fixture API inventory', host: 'localhost', root: '/inventory', list: '/inventory',
    write: '/inventory', collection: 'items', input: 'label', cors: true },
  { name: 'Fixture API work items', host: '127.0.0.1', root: '/work-items', list: '/work-items/find',
    write: '/work-items/add', collection: 'workItems', input: 'summary', cors: false },
];

function fixturePage(flow) {
  const config = JSON.stringify({ flow, secrets: fixtureSecrets });
  return `<!doctype html><html><meta charset="utf-8"><title>${flow.name}</title>
  <body><h1>${flow.name}</h1><p>Local API fixture with synthetic data.</p>
  <button data-case="list">GET list (limit 1)</button>
  <button data-case="protected">GET protected (401)</button>
  <button data-case="missing">GET missing (404)</button>
  <button data-case="error">GET error (500)</button>
  <button data-case="disconnect">POST disconnect</button>
  <button data-case="write">POST JSON (adds one item)</button>
  <button data-case="form">POST form</button>
  <button data-case="text">GET text</button>
  <button data-case="large">GET large response</button>
  <p id="fx-status" role="status">Ready</p><pre id="fx-output"></pre>
  <script type="module">
    const { flow, secrets } = ${config};
    const commands = {
      list: [flow.list + '?limit=1&token=' + secrets.query, { headers: { 'x-fixture-run': 'list', 'x-api-key': secrets.header } }],
      protected: [flow.root + '/protected'], missing: [flow.root + '/missing'], error: [flow.root + '/error'],
      disconnect: [flow.root + '/disconnect', { method: 'POST', body: 'fixture' }],
      write: [flow.write, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': secrets.header },
        body: JSON.stringify({ [flow.input]: 'Fixture entry', apiToken: secrets.request }) }],
      form: [flow.root + '/form', { method: 'POST',
        body: new URLSearchParams({ label: 'Fixture form', token: secrets.request }) }],
      text: [flow.root + '/text'], large: [flow.root + '/large'],
    };
    const status = document.querySelector('#fx-status');
    const output = document.querySelector('#fx-output');
    for (const button of document.querySelectorAll('button')) button.onclick = async () => {
      status.textContent = 'Running';
      output.textContent = '';
      try {
        const response = await fetch(...commands[button.dataset.case]);
        output.textContent = (await response.text()).slice(0, 500);
        status.textContent = 'Done: HTTP ' + response.status;
      } catch { status.textContent = 'Done: network failure'; }
    };
  </script></body></html>`;
}

async function startFlow(flow, port, requests, logger) {
  const rows = Array.from({ length: 3 }, (_, index) => ({
    id: index + 1, [flow.input]: ['Alpha', 'Beta', 'Gamma'][index],
  }));
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://' + req.headers.host);
    // Keep each fixture request on a fresh socket so Chrome does not retry a stale connection.
    res.setHeader('Connection', 'close');
    if (url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(fixturePage(flow));
      return;
    }
    if (url.pathname === '/favicon.ico') { res.writeHead(204).end(); return; }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString('utf8');
    const record = { flow: flow.root, method: req.method, host: req.headers.host, path: url.pathname,
      query: [...url.searchParams], headers: req.headers, body, status: null };
    requests.push(record);
    res.setHeader('Cache-Control', 'no-store');
    if (flow.cors) res.setHeader('Access-Control-Allow-Origin', '*');
    const send = (status, data, type = 'application/json') => {
      record.status = status;
      // Keep the full synthetic response available for automated comparison without printing it in UAT.
      const responseBody = type === 'application/json' ? JSON.stringify(data) : data;
      logger?.(record);
      record.responseBody = responseBody;
      record.responseHeaders = res.getHeaders();
      res.writeHead(status, { 'Content-Type': type }).end(responseBody);
    };

    if (req.method === 'GET' && url.pathname === flow.list) {
      const limit = Math.max(0, Math.min(rows.length, Number(url.searchParams.get('limit') ?? rows.length) || 0));
      res.setHeader('X-Session-Token', fixtureSecrets.header);
      send(200, { [flow.collection]: rows.slice(0, limit), total: rows.length, apiToken: fixtureSecrets.response });
    } else if (req.method === 'POST' && url.pathname === flow.write) {
      let data;
      try { data = JSON.parse(body); } catch { send(400, { error: 'Invalid JSON' }); return; }
      const row = { id: rows.length + 1, [flow.input]: String(data?.[flow.input] ?? '') };
      rows.push(row);
      send(201, { created: row, received: data, total: rows.length });
    } else if (url.pathname === flow.root + '/protected') {
      if (!req.headers.authorization) send(401, { error: 'Authorization is required' });
      else send(200, { authorized: true, echo: req.headers.authorization });
    } else if (url.pathname === flow.root + '/error') send(500, { error: 'Synthetic server failure' });
    else if (url.pathname === flow.root + '/disconnect') { logger?.(record); req.socket.destroy(); }
    else if (url.pathname === flow.root + '/form') send(200, { received: Object.fromEntries(new URLSearchParams(body)) });
    else if (url.pathname === flow.root + '/text') send(200, 'fixture token=' + fixtureSecrets.response, 'text/plain');
    else if (url.pathname === flow.root + '/large') send(200, JSON.stringify({ data: 'x'.repeat(75_000) }), 'text/plain');
    else send(404, { error: 'Synthetic route not found' });
  });
  server.listen(port, flow.host);
  try {
    await once(server, 'listening');
  } catch (error) {
    if (error.code === 'EADDRINUSE') throw new Error('Port ' + port + ' for ' + flow.name + ' is already in use');
    throw error;
  }
  return {
    url: 'http://' + flow.host + ':' + server.address().port + '/',
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }),
  };
}

export async function apiFixture({ ports = [4713, 4714], logger, ipv4Only = false } = {}) {
  const requests = [];
  const servers = [];
  try {
    for (const [index, flow] of apiFlows.entries()) {
      servers.push(await startFlow(ipv4Only ? { ...flow, host: '127.0.0.1' } : flow, ports[index], requests, logger));
    }
  } catch (error) {
    await Promise.all(servers.map(server => server.close()));
    throw error;
  }
  return { urls: servers.map(server => server.url), requests, close: () => Promise.all(servers.map(server => server.close())) };
}
