import http from 'node:http';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';

export const consoleToken = 'FixtureConsole98_Secret67';
export const technicalName = 'Fixture technical cases';
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const cases = {
  '/cases/ok': { status: 200, category: 'json', resourceType: 'Fetch' },
  '/cases/not-found': { status: 404, category: 'json', resourceType: 'XHR', finding: 'http-4xx' },
  '/cases/server-error': { status: 500, category: 'json', resourceType: 'Fetch', finding: 'http-5xx' },
  '/cases/disconnect': { status: null, category: 'retrieval-failed', resourceType: 'Fetch', finding: 'network-failure' },
  '/cases/cancel': { status: 200, category: 'retrieval-failed', resourceType: 'Fetch', canceled: true },
  '/cases/no-content': { status: 204, category: 'empty', resourceType: 'Fetch' },
  '/cases/zero-length': { status: 200, category: 'empty', resourceType: 'Fetch' },
  '/cases/html': { status: 200, category: 'text', resourceType: 'Fetch' },
  '/cases/image.svg': { status: 200, category: 'unsupported-type', resourceType: 'Image', static: true },
  '/cases/script.js': { status: 200, category: 'unsupported-type', resourceType: 'Script', static: true },
  '/cases/style.css': { status: 200, category: 'unsupported-type', resourceType: 'Stylesheet', static: true },
  '/cases/font.woff2': { status: 200, category: 'unsupported-type', resourceType: 'Font', static: true },
  '/collect/beacon': { status: 204, category: 'empty', resourceType: 'Ping', thirdParty: true, tracking: true },
  '/collect/pixel.gif': { status: 200, category: 'unsupported-type', resourceType: 'Image', static: true, thirdParty: true, tracking: true },
  '/cases/redirect': { status: 302, category: 'capture-limit', resourceType: 'Fetch' },
  '/cases/redirected': { status: 200, category: 'json', resourceType: 'Fetch' },
  '/cases/hold': { status: null, category: 'capture-limit', resourceType: 'Fetch' },
  '/cases/excluded': { status: 200, category: 'json', resourceType: 'Fetch' },
};
const clientEvents = [
  { source: 'consoleAPICalled', level: 'error', finding: 'console-error' },
  { source: 'exceptionThrown', level: 'error', finding: 'uncaught-exception' },
];

export async function technicalFixture({ port = 0, logPath } = {}) {
  const requests = [];
  const console = [];
  const server = http.createServer((req, res) => {
    const route = new URL(req.url, 'http://localhost').pathname;
    if (route === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' }).end(page(server.address().port));
      return;
    }
    const spec = Object.hasOwn(cases, route) ? cases[route] : null;
    if (!spec) {
      res.writeHead(204).end();
      return;
    }
    requests.push({ method: req.method, host: req.headers.host, route, ...spec });
    res.setHeader('Cache-Control', 'no-store');
    switch (route) {
      case '/cases/disconnect':
        req.socket.destroy();
        return;
      case '/cases/hold':
        return;
      case '/cases/cancel':
        res.writeHead(200, { 'Content-Type': 'application/json' }).write('{');
        return;
      case '/cases/no-content':
      case '/collect/beacon':
        res.writeHead(204).end();
        return;
      case '/cases/zero-length':
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '0' }).end();
        return;
      case '/cases/html':
        res.writeHead(200, { 'Content-Type': 'text/html' }).end('<p>Fixture</p>');
        return;
      case '/cases/image.svg':
        res.writeHead(200, { 'Content-Type': 'image/svg+xml' })
          .end('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>');
        return;
      case '/cases/script.js':
        res.writeHead(200, { 'Content-Type': 'application/javascript' }).end('void 0;');
        return;
      case '/cases/style.css':
        res.writeHead(200, { 'Content-Type': 'text/css' }).end('body { color: #224; }');
        return;
      case '/cases/font.woff2':
        // Intentionally minimal fixture response. FontFace rejects it and the page handles that rejection.
        res.writeHead(200, { 'Content-Type': 'font/woff2' }).end('wOF2 synthetic fixture');
        return;
      case '/collect/pixel.gif':
        res.writeHead(200, { 'Content-Type': 'image/gif' }).end(gif);
        return;
      case '/cases/redirect':
        res.writeHead(302, { Location: '/cases/redirected' }).end();
        return;
      case '/cases/ok':
        console.push(...clientEvents);
        break;
    }
    res.writeHead(spec.status, { 'Content-Type': 'application/json' }).end('{"fixture":true}');
  });
  server.listen(port);
  try {
    await once(server, 'listening');
  } catch (error) {
    if (error.code === 'EADDRINUSE') {
      throw new Error('Port ' + port + ' for ' + technicalName +
        ' is already in use. Stop the other process or set QAW_FIXTURE_PORT_C to a free port.');
    }
    throw error;
  }
  return {
    url: 'http://localhost:' + server.address().port + '/',
    requests,
    console,
    async save() {
      if (logPath) await writeFile(logPath, JSON.stringify({ requests, console }, null, 2) + '\n');
    },
    close() {
      const closed = new Promise(resolve => server.close(resolve));
      server.closeAllConnections();
      return closed;
    },
  };
}

function page(port) {
  return `<!doctype html>
<html lang="en">
<title>${technicalName}</title>
<h1>${technicalName}</h1>
<p>Synthetic fixture data (fixture)</p>
<button id="fx-technical">4. Technical cases (fixture)</button>
<p id="fx-status" role="status">Ready</p>
<script>
const other = 'http://127.0.0.1:${port}';
async function response(path, options) {
  await (await fetch(path, options)).arrayBuffer();
}
function xhr(path) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('GET', path);
    request.onload = resolve;
    request.onerror = reject;
    request.send();
  });
}
function asset(tag, attrs) {
  return new Promise((resolve, reject) => {
    const element = Object.assign(document.createElement(tag), attrs);
    element.onload = resolve;
    element.onerror = reject;
    document.head.append(element);
  });
}
async function cancelFetch() {
  const controller = new AbortController();
  const result = await fetch('/cases/cancel', { signal: controller.signal });
  controller.abort();
  try {
    await result.text();
  } catch (error) {
    if (error.name !== 'AbortError') throw error;
  }
}
const button = document.getElementById('fx-technical');
const status = document.getElementById('fx-status');
button.onclick = async () => {
  button.disabled = true;
  status.textContent = 'Running';
  try {
    await Promise.all([
      response('/cases/ok'),
      xhr('/cases/not-found'),
      response('/cases/server-error'),
      response('/cases/disconnect', { method: 'POST', body: 'fixture' }).catch(error => {
        if (!(error instanceof TypeError)) throw error;
      }),
      cancelFetch(),
      response('/cases/no-content'),
      response('/cases/zero-length'),
      response('/cases/html'),
      asset('img', { src: '/cases/image.svg', alt: '' }),
      asset('script', { src: '/cases/script.js' }),
      asset('link', { href: '/cases/style.css', rel: 'stylesheet' }),
      new FontFace('Fixture', 'url(/cases/font.woff2)').load().catch(() => {}),
      asset('img', { src: other + '/collect/pixel.gif', alt: '' }),
      response('/cases/redirect'),
    ]);
    if (!navigator.sendBeacon(other + '/collect/beacon', 'fixture')) throw new Error('Beacon not queued');
    console.error('Fixture console error token=${consoleToken}');
    setTimeout(() => { throw new Error('Fixture uncaught exception'); }, 0);
    status.textContent = 'Done';
  } catch (error) {
    status.textContent = 'Failed: ' + (error?.message ?? error?.type);
  } finally {
    button.disabled = false;
  }
};
</script>
</html>`;
}
