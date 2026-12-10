import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const fakeSecret = 'QAW_FAKE_SECRET_9902';

export async function startSuiteFixture(port = 0) {
  let state = 'Good';
  const received = [];
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://127.0.0.1');
    const send = (status, value) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(value));
    };
    const authorized = request.headers['x-api-key'] === fakeSecret;
    received.push({ method: request.method, path: pathname, url: request.url,
      cookiePresent: request.headers.cookie !== undefined, authorized });
    if (request.method === 'POST' && pathname === '/__state') {
      try {
        request.setEncoding('utf8');
        let input = '';
        for await (const chunk of request) {
          input += chunk;
          if (input.length > 1024) return send(413, { error: 'State input is too large.' });
        }
        const selected = JSON.parse(input).state;
        if (!['Good', 'Changed', 'Reset'].includes(selected)) return send(400, { error: 'Unknown state.' });
        state = selected === 'Reset' ? 'Good' : selected;
        return send(200, { state });
      } catch {
        return send(400, { error: 'Enter a JSON state.' });
      }
    }
    if (request.method === 'GET') {
      if (pathname === '/courses') return send(200, state === 'Changed' ? { items: [] } : [{ id: 1 }]);
      if (pathname === '/profile') return send(200, { name: 'Fixture' });
      if (pathname === '/private') {
        if (!authorized) return send(401, { error: 'X-Api-Key required.' });
        response.setHeader('x-fixture-echo', fakeSecret);
        return send(200, { echo: fakeSecret });
      }
    }
    send(404, { error: 'Unknown route.' });
  });
  await new Promise((resolveListening, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolveListening);
  });
  return { origin: 'http://127.0.0.1:' + server.address().port, received,
    close: () => new Promise((resolveClose, reject) => {
      server.close(error => error ? reject(error) : resolveClose());
    }) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? 0);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Choose a port from 0 to 65535.');
  const fixture = await startSuiteFixture(port);
  process.stdout.write(fixture.origin + '\n');
}
