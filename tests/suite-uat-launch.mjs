// UAT launcher for API regression suites (AR + M6). Starts fixtures/suite.mjs and serves ONE page on the same origin as the API,
// so a QA can capture the requests with the normal "Start recording" and never needs DevTools.
//   node tests/suite-uat-launch.mjs [port]      (default 4715)   ->  open http://localhost:<port>/
// The page offers: GET /courses, GET /profile, and the fixture state (Good / Changed / Reset). Everything else is proxied to the fixture.
import { createServer } from 'node:http';
import { startSuiteFixture } from '../fixtures/suite.mjs';

const port = Number(process.argv[2] ?? 4715);
const fixture = await startSuiteFixture(0);
const page = `<!doctype html><meta charset="utf-8"><title>Course API fixture (suite UAT)</title>
<style>body{font:15px system-ui;margin:24px;max-width:640px}button{font:inherit;padding:8px 14px;margin:4px 6px 4px 0}pre{background:#f3f4f6;padding:10px;white-space:pre-wrap}</style>
<h1>Course API fixture</h1>
<p>Synthetic API for the suite UAT. The state decides what <code>GET /courses</code> returns.</p>
<h2>Requests (record these)</h2>
<button data-get="/courses">GET /courses</button><button data-get="/profile">GET /profile</button>
<h2>State</h2>
<button data-state="Good">Good: /courses returns a list</button><button data-state="Changed">Changed: /courses returns an object (still HTTP 200)</button><button data-state="Reset">Reset (back to Good)</button>
<p>Current state: <strong id="state">Good</strong></p>
<pre id="out">Nothing sent yet.</pre>
<script>
const out = document.getElementById('out');
for (const b of document.querySelectorAll('[data-get]')) b.onclick = async () => { const r = await fetch(b.dataset.get); out.textContent = 'GET ' + b.dataset.get + ' -> HTTP ' + r.status + '\\n' + await r.text(); };
for (const b of document.querySelectorAll('[data-state]')) b.onclick = async () => { const r = await fetch('/__state', { method: 'POST', body: JSON.stringify({ state: b.dataset.state }) }); const j = await r.json(); document.getElementById('state').textContent = j.state === 'Good' && b.dataset.state === 'Reset' ? 'Good (reset)' : j.state; out.textContent = 'State set: ' + b.dataset.state; };
</script>`;

const server = createServer(async (request, response) => {
  const { pathname } = new URL(request.url, 'http://x');
  if (request.method === 'GET' && pathname === '/') { response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); response.end(page); return; }
  const chunks = []; for await (const chunk of request) chunks.push(chunk);
  const upstream = await fetch(fixture.origin + request.url, { method: request.method, headers: Object.fromEntries(Object.entries(request.headers).filter(([k]) => /^(x-api-key|content-type)$/i.test(k))),
    body: ['GET', 'HEAD'].includes(request.method) ? undefined : Buffer.concat(chunks) });
  response.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json' });
  response.end(Buffer.from(await upstream.arrayBuffer()));
});
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, 'localhost', resolve); });
console.log(`Suite UAT page: http://localhost:${port}/  (Ctrl+C to stop)`);
