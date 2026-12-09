import { assertionsFixture, flows } from './assertions.mjs';

// Starts both fixture flows (the same synthetic servers the tests use) and prints their URLs for UAT.
const fixture = await assertionsFixture();
console.log('\nQA Workbench UAT fixtures are running (synthetic data, labelled fixture).\n');
flows.forEach((flow, i) => console.log(`  Flow ${'AB'[i]} - ${flow.name}: ${fixture.urls[i]}`));
console.log('\nExtension folder to load (Load unpacked): ' + new URL('../dist', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
console.log('Press Ctrl+C to stop the fixtures.\n');
const stop = async () => { await fixture.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
