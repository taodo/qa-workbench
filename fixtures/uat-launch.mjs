import { assertionsFixture, flows } from './assertions.mjs';
import { technicalFixture, technicalName } from './technical.mjs';
import { apiFixture, apiFlows } from './api.mjs';

// Starts the fixture flows (the same synthetic servers the tests use) for UAT, on fixed ports so
// that saved profiles (which match host:port) stay valid across restarts.
// Override with QAW_FIXTURE_PORT_A through QAW_FIXTURE_PORT_E.
const ports = [Number(process.env.QAW_FIXTURE_PORT_A ?? 4710), Number(process.env.QAW_FIXTURE_PORT_B ?? 4711)];
let fixture;
let technical;
let api;
try {
  fixture = await assertionsFixture({ ports });
  technical = await technicalFixture({ port: Number(process.env.QAW_FIXTURE_PORT_C ?? 4712) });
  api = await apiFixture({ ports: [Number(process.env.QAW_FIXTURE_PORT_D ?? 4713),
    Number(process.env.QAW_FIXTURE_PORT_E ?? 4714)], logger: row => console.log('[API fixture]', JSON.stringify(row)) });
} catch (error) {
  console.error('\nCannot start the UAT fixtures: ' + error.message + '\n');
  await Promise.all([fixture?.close(), technical?.close(), api?.close()]);
  process.exit(1);
}
console.log('\nQA Workbench UAT fixtures are running (synthetic data, labelled fixture).\n');
flows.forEach((flow, i) => console.log(`  Flow ${'AB'[i]} - ${flow.name}: ${fixture.urls[i]}`));
console.log(`  Flow C - ${technicalName}: ${technical.url}`);
apiFlows.forEach((flow, i) => console.log(`  Flow ${'DE'[i]} - ${flow.name}: ${api.urls[i]}`));
console.log('\nPorts are fixed, so profiles stay valid when you restart this command.');
console.log('Extension folder to load (Load unpacked): ' + new URL('../dist', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
console.log('Press Ctrl+C to stop the fixtures.\n');
const stop = async () => { await Promise.all([fixture.close(), technical.close(), api.close()]); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
