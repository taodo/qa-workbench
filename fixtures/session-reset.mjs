import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

/** Token segment that the path masking treats as a secret (it becomes {{redacted:path-3}} in /api/quality/<token>). */
export const qualityToken = 'Zk9dQ2xP4mN7vB1xTq8RwY3sLd0hJf5a';
export const accountHeader = 'x-dqa-account';
export const accountValue = 'QAW_FAKE_SECRET_9902';

/**
 * Local fixture for the session-reset checks. A page with two buttons issues the two requests the QA records
 * (GET /api/quality/<token> with x-dqa-account, GET /courses). `received` lets a test count what reached the server per path.
 */
export async function startSessionResetFixture(port = 0) {
  const received = [];
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://127.0.0.1');
    if (request.method === 'GET' && pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html' });
      return response.end('<!doctype html><title>Session reset fixture</title><body><h1>Session reset fixture</h1></body>');
    }
    received.push({ method: request.method, path: pathname, account: request.headers[accountHeader] ?? null });
    const send = (status, value) => { response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); response.end(JSON.stringify(value)); };
    if (request.method === 'GET' && pathname.startsWith('/api/quality/')) return send(200, [{ id: 1, score: 9 }]);
    if (request.method === 'GET' && pathname === '/courses') return send(200, [{ id: 1, title: 'Intro' }]);
    send(404, { error: 'Unknown route.' });
  });
  await new Promise((done, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', done); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  return { origin, received, hits: pathname => received.filter(r => r.path === pathname).length,
    close: () => new Promise((done, reject) => server.close(error => error ? reject(error) : done())) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const fixture = await startSessionResetFixture(Number(process.argv[2] ?? 0));
  process.stdout.write(fixture.origin + '\n');
}
