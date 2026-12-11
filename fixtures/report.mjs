import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const page = `<!doctype html>
<meta charset="utf-8">
<title>Session report fixture</title>
<h1>Session report fixture</h1>
<button id="orders">GET /api/orders</button>
<button id="items">GET /api/items</button>
<button id="checkout">POST /api/checkout</button>
<button id="console">Log console error</button>
<p id="status" role="status"></p>
<fieldset><legend>Server state for GET /api/orders (UAT)</legend>
<button id="state-500">Fail (HTTP 500)</button>
<button id="state-200">Recover (HTTP 200)</button>
<button id="state-401">Require login (HTTP 401)</button>
<span id="state" role="status"></span></fieldset>
<script>
async function send(method, path) {
  const response = await fetch(path, { method });
  await response.text();
  document.querySelector('#status').textContent = method + ' ' + path + ' returned HTTP ' + response.status;
}
document.querySelector('#orders').onclick = () => send('GET', '/api/orders');
document.querySelector('#items').onclick = () => send('GET', '/api/items');
document.querySelector('#checkout').onclick = () => send('POST', '/api/checkout');
for (const code of [500, 200, 401]) document.querySelector('#state-' + code).onclick = async () => {
  const response = await fetch('/__state', { method: 'POST', body: JSON.stringify({ orders: code }) });
  document.querySelector('#state').textContent = response.ok ? 'GET /api/orders now answers HTTP ' + code : 'Could not change the state';
};
document.querySelector('#console').onclick = () => console.error('Fixture console error');
</script>`;

export async function start(port = 0) {
  let orders = 500;
  const hits = new Map();
  const server = createServer(async (request, response) => {
    const { pathname: path, searchParams } = new URL(request.url, 'http://127.0.0.1');
    const route = request.method + ' ' + path;
    const send = (status, value) => {
      response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      response.end(JSON.stringify(value));
    };
    if (route === 'GET /__count') return send(200, Object.fromEntries(hits));
    if (route === 'POST /__count/reset') {
      hits.clear();
      return send(200, { ok: true });
    }
    if (route === 'POST /__state') {
      try {
        let body = '';
        for await (const chunk of request) {
          body += chunk;
          if (body.length > 128) return send(400, { error: 'State body too large.' });
        }
        const next = JSON.parse(body)?.orders;
        if ([200, 401, 500].includes(next)) {
          orders = next;
          return send(200, { orders });
        }
      } catch {
        // Invalid JSON uses the same response as an unsupported mode.
      }
      return send(400, { error: 'Use orders mode 500, 200, or 401.' });
    }
    hits.set(route, (hits.get(route) ?? 0) + 1);
    switch (route) {
      case 'GET /':
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        return response.end(page);
      case 'GET /favicon.ico':
        response.writeHead(204);
        return response.end();
      case 'GET /api/orders':
        return send(orders, { orders: [], ok: orders === 200, token: 'fixture-body-token', note: 'sample '.repeat(60) });
      case 'GET /api/items':
        return send(200, { items: { sample: true } });
      case 'GET /api/unknown': {
        const echo = searchParams.get('token') ?? '';
        return send(404, { error: 'Unknown fixture route.', echo, encoded: encodeURIComponent(echo) });
      }
      case 'POST /api/checkout':
        return send(500, { error: 'Fixture failure' });
      default:
        return send(404, { error: 'Unknown fixture route.' });
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  return { origin, close: () => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  }) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const fixture = await start(Number(process.argv[2] ?? 0));
  process.stdout.write('Session report fixture: ' + fixture.origin + '/  (Ctrl+C to stop)\n');
}
