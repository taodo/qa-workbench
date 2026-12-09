import http from 'node:http';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';

export const markers = ['FIXTURE_CREDENTIAL_A91', 'FIXTURE_COOKIE_D82', 'FIXTURE_QUERY_E73'];
export const frameNames = ['main', 'child', 'nested'];

const pathValues = ['eyJmaXh0dXJlIjp0cnVlfQ.eyJpZCI6IjVYIn0.FixtureSig059',
  'path-case-928@fixture.invalid', 'pathK942'];
const pathCases = [
  ['login/' + pathValues[0], 'login/:redacted', 'jwt'],
  ['users/' + encodeURIComponent(pathValues[1]) + '/profile', 'users/:redacted/profile', 'email'],
  ['api-key/' + pathValues[2], 'api-key/:redacted', 'named-key'],
];
export const pathMarkers = [...new Set(pathValues.flatMap(value => [value, encodeURIComponent(value)]))];

export async function startFixture(logPath) {
  const rows = [];
  const servers = [http.createServer(handler), http.createServer(handler)];
  let origins;
  for (const server of servers) {
    server.listen(0);
    await once(server, 'listening');
  }
  origins = [`http://localhost:${servers[0].address().port}`,
    `http://127.0.0.1:${servers[1].address().port}`];

  async function handler(req, res) {
    const url = new URL(req.url, 'http://fixture.invalid');
    const [, group, frame, phase, endpoint] = url.pathname.split('/');
    res.setHeader('Cache-Control', 'no-store');
    if (group === 'page' && frameNames.includes(frame)) {
      const next = frame === 'main' ? origins[1] + '/page/child' :
        frame === 'child' ? origins[0] + '/page/nested' : '';
      res.setHeader('Content-Type', 'text/html');
      res.end(page(frame, next));
      return;
    }
    if (group !== 'sample' || !frameNames.includes(frame)) {
      res.writeHead(204).end();
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
    let route = url.pathname;
    let sample = endpoint === 'binary' ? null : input?.sample ?? url.searchParams.get('sample');
    if (phase === 'path-redaction') {
      const base = '/sample/' + frame + '/path-redaction/';
      const match = pathCases.find(([suffix]) => url.pathname === base + suffix);
      if (!match) {
        res.writeHead(404).end();
        return;
      }
      route = base + match[1];
      sample = match[2];
    }
    const status = req.method === 'POST' ? 201 : 200;
    rows.push({ frame, phase, method: req.method, route, status, sample });
    if (endpoint === 'binary') {
      res.writeHead(status, { 'Content-Type': 'application/octet-stream' }).end(Buffer.from([1, 2]));
    } else {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Set-Cookie': `fixture=${markers[1]}; Path=/`,
        'X-Api-Key': markers[0],
      }).end(JSON.stringify({ sample, authToken: input?.authToken ?? markers[0] }));
    }
  }

  return {
    url: origins[0] + '/page/main',
    rows,
    async save() {
      const counts = Object.fromEntries(frameNames.map(frame =>
        [frame, rows.filter(row => row.frame === frame).length]));
      await writeFile(logPath, JSON.stringify({ counts, requests: rows }, null, 2) + '\n');
    },
    async close() {
      await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
    },
  };
}

function page(frame, next) {
  return `<!doctype html>
<title>QA Workbench fixture - ${frame}</title>
<h1>Fixture data - ${frame}</h1>
${next ? `<iframe src="${next}"></iframe>` : ''}
<script>
const frame = ${JSON.stringify(frame)};
const [token, cookie, query] = ${JSON.stringify(markers)};
const credentialPaths = ${JSON.stringify(pathCases.map(([suffix]) => suffix))};
window.exercisePathRedaction = async () => {
  for (const suffix of credentialPaths) {
    await (await fetch('/sample/' + frame + '/path-redaction/' + suffix)).json();
  }
};
window.exerciseFixture = async phase => {
  const base = '/sample/' + frame + '/' + phase;
  await (await fetch(base + '/repeat?sample=' + frame + '-first&credential=' + query)).json();
  await (await fetch(base + '/repeat?sample=' + frame + '-second&credential=' + query)).json();
  await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', base + '/write');
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.setRequestHeader('Authorization', 'Bearer ' + token);
    xhr.setRequestHeader('X-Session-Token', token);
    xhr.onload = resolve;
    xhr.onerror = reject;
    xhr.send(JSON.stringify({ sample: frame + '-xhr', authToken: token }));
  });
  await (await fetch(base + '/binary')).arrayBuffer();
  if (phase === 'active') {
    console.log('fixture log ' + frame, token, cookie);
    console.error('fixture error ' + frame);
    setTimeout(() => { throw new Error(token); }, 0);
  }
};
</script>`;
}
