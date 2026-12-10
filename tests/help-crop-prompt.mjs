import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

// Crops Chrome's own permission dialog out of the native window capture written by tests/help-shots.mjs (authorize-window.png)
// and numbers the Allow button. Only the dialog is kept: no tab strip, bookmarks, banner or anything outside the dialog.
// usage: node tests/help-crop-prompt.mjs <authorize-window.png> [out.png]   (crop box: the dialog of Chrome for Testing 159 at this window size)
const [input, output = 'src/help/img/aw-8-authorize.png'] = process.argv.slice(2);
const crop = { x: 366, y: 92, w: 562, h: 284 };
const allow = { x: 738, y: 293, w: 82, h: 47 };
const png = readFileSync(input);
const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
if (width < crop.x + crop.w || height < crop.y + crop.h) throw new Error(`window capture ${width}x${height} is smaller than the crop box`);
const browser = await chromium.launch({ channel: 'chromium', executablePath: chromium.executablePath() });
try {
  const page = await browser.newPage({ viewport: { width: crop.w, height: crop.h } });
  const bx = allow.x - crop.x - 4, by = allow.y - crop.y - 4;
  await page.setContent(`<body style="margin:0"><div id="c" style="position:relative;width:${crop.w}px;height:${crop.h}px;overflow:hidden">
<img id="i" src="data:image/png;base64,${png.toString('base64')}" style="position:absolute;left:${-crop.x}px;top:${-crop.y}px">
<div style="position:absolute;left:${bx}px;top:${by}px;width:${allow.w + 8}px;height:${allow.h + 8}px;border:3px solid #e11d48;border-radius:24px;box-sizing:border-box"></div>
<div style="position:absolute;left:${bx - 8}px;top:${by - 10}px;width:26px;height:26px;border-radius:50%;background:#e11d48;color:#fff;font:700 15px/26px system-ui,sans-serif;text-align:center;border:2px solid #fff;box-sizing:border-box">1</div></div>`);
  await page.waitForFunction(() => document.getElementById('i').complete);
  await page.locator('#c').screenshot({ path: path.resolve(output) });
  console.log('saved', output);
} finally { await browser.close(); }
