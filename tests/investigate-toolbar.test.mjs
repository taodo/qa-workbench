import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';

const iconCalls = [];
const badgeCalls = [];
let iconGate;
globalThis.ImageData = class {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
globalThis.chrome = {
  storage: { local: { get: async () => ({}) } },
  sidePanel: { setPanelBehavior: async () => {} },
  action: {
    setPopup: async () => {},
    setTitle: async () => {},
    setBadgeText: async ({ text }) => { badgeCalls.push(text); },
    setIcon: async options => { iconCalls.push(options); await iconGate; },
  },
};

const manifest = JSON.parse(await readFile(new URL('../dist/manifest.json', import.meta.url), 'utf8'));
// The worker passes absolute paths: relative ones resolve against /background/ and fail to fetch.
const absoluteIcon = Object.fromEntries(Object.entries(manifest.action.default_icon).map(([size, path]) => [size, '/' + path]));
const toolbar = await import('../dist/background/toolbar.js');
await toolbar.toolbarReady;

function dotPixel(frame, size) {
  const x = size * 12.75 / 16;
  const y = size * 3.25 / 16;
  const offset = (Math.floor(y) * size + Math.floor(x)) * 4;
  return [...frame.imageData[size].data.slice(offset, offset + 4)];
}

test('manifest declares and ships the shared magnifier icon at all four sizes', async () => {
  const sizes = [16, 32, 48, 128];
  assert.deepEqual(Object.keys(manifest.icons), sizes.map(String));
  const { toolbarIconPixels } = await import('../dist/background/toolbar-icon.js');
  for (const size of sizes) {
    const path = manifest.icons[size];
    if (size <= 32) assert.equal(manifest.action.default_icon[size], path);
    const png = await readFile(new URL('../dist/' + path, import.meta.url));
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
    const rows = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
    const pixels = Buffer.concat(Array.from({ length: size }, (_, row) =>
      rows.subarray(row * (size * 4 + 1) + 1, (row + 1) * (size * 4 + 1))));
    assert.deepEqual(pixels, Buffer.from(toolbarIconPixels(size)));
  }
});

test('recording starts bright, breathes every 1200 ms, and clears the dot and badge on stop and restart', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  assert.deepEqual(iconCalls.at(-1), { path: absoluteIcon });

  await toolbar.showRecording({ recording: true, host: 'example.test' });
  const first = iconCalls.at(-1);
  const expected = [241, 39, 56, 255];
  for (const size of [16, 32]) assert.deepEqual(dotPixel(first, size), expected);
  const start = iconCalls.length - 1;

  t.mock.timers.tick(99);
  await setImmediate();
  assert.equal(iconCalls.length, start + 1);
  t.mock.timers.tick(1);
  await setImmediate();
  for (let step = 2; step <= 12; step++) {
    t.mock.timers.tick(100);
    await setImmediate();
  }

  assert.equal(iconCalls.length, start + 13);
  for (const size of [16, 32]) {
    const red = iconCalls.slice(start).map(frame => dotPixel(frame, size)[0]);
    assert.deepEqual(red.slice(0, 6), red.slice(7).reverse());
    assert.equal(new Set(red).size, 7);
    // The animated fill blends red over the dark-red center so it stays red through the pulse.
    const minOpacity = (Math.min(...red) - 124) / (241 - 124);
    assert.ok(minOpacity >= 0.55 && minOpacity < 0.57);
    assert.deepEqual(dotPixel(iconCalls.at(-1), size), expected);
  }

  let resolveIcon;
  iconGate = new Promise(resolve => { resolveIcon = resolve; });
  t.mock.timers.tick(100);
  await setImmediate();
  const stop = toolbar.showRecording({ recording: false });
  iconGate = undefined;
  resolveIcon();
  await stop;
  assert.deepEqual(iconCalls.at(-1), { path: absoluteIcon });

  const stopped = iconCalls.length;
  t.mock.timers.tick(1200);
  await setImmediate();
  assert.equal(iconCalls.length, stopped);

  const restarted = await import('../dist/background/toolbar.js?restart');
  await restarted.toolbarReady;
  assert.equal(iconCalls.length, stopped + 1);
  assert.deepEqual(iconCalls.at(-1), { path: absoluteIcon });
  assert.deepEqual(badgeCalls, ['', '', '', '']);
});
