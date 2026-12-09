import { assertionsFixture, flows } from './assertions.mjs';

// Starts both fixture flows (the same synthetic servers the tests use) for UAT, on fixed ports so
// that saved profiles (which match host:port) stay valid across restarts.
// Override with QAW_FIXTURE_PORT_A / QAW_FIXTURE_PORT_B.
const ports = [Number(process.env.QAW_FIXTURE_PORT_A ?? 4710), Number(process.env.QAW_FIXTURE_PORT_B ?? 4711)];
let fixture;
try {
  fixture = await assertionsFixture({ ports });
} catch (error) {
  console.error('\nCannot start the UAT fixtures: ' + error.message + '\n');
  process.exit(1);
}
console.log('\nQA Workbench UAT fixtures are running (synthetic data, labelled fixture).\n');
flows.forEach((flow, i) => console.log(`  Flow ${'AB'[i]} - ${flow.name}: ${fixture.urls[i]}`));
console.log('\nPorts are fixed, so profiles stay valid when you restart this command.');
console.log('Extension folder to load (Load unpacked): ' + new URL('../dist', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
console.log('Press Ctrl+C to stop the fixtures.\n');
const stop = async () => { await fixture.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
