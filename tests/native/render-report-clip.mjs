// Renders the scenes written by scripts/site-demo.mjs into an easy-to-watch 1080p MP4 (H.264), using Google Chrome's own encoder
// (canvas + MediaRecorder). Each scene: large step caption, the website on the left, the side panel zoomed around the highlighted
// control on the right, red highlight boxes, a progress bar; intro and summary cards. No external tools needed.
//   node tests/native/render-report-clip.mjs [scenesDir] [out.mp4]
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const dir = path.resolve(process.argv[2] ?? 'evidence/report/native/scenes');
const outFile = path.resolve(process.argv[3] ?? 'evidence/report/qa-workbench-report-investigate.mp4');
const facts = JSON.parse(readFileSync(path.join(dir, 'facts.json'), 'utf8'));
const scenes = readdirSync(dir).filter(d => /^\d+$/.test(d)).sort().map(d => ({ id: d, ...JSON.parse(readFileSync(path.join(dir, d, 'meta.json'), 'utf8')) }));
const intro = { type: 'title', title: 'QA Workbench: Lite mode, session report, Investigate failure', lines: [
  'Lite mode: the toolbar icon opens a small popup. Start recording',
  'Test the website normally. A red dot shows that recording is on',
  'The popup always names the recorded tab, even when another tab is active',
  'Stop: the panel opens on the report of that session. What failed, how often',
  'Investigate failure: one safe GET, and a plain verdict'], sub: `Recorded ${new Date().toISOString().slice(0, 10)} · real Chrome · real toolbar, popup and side panel · local synthetic fixture (${facts.site})` };
const outro = { type: 'title', title: 'Summary', lines: facts.summary ?? [], sub: 'Investigate sends at most one GET request, only after you authorize the website. Values you type for a replay are never stored.' };
const all = [intro, ...scenes, outro];
const durationOf = s => s.type === 'title' ? 7 : s.type === 'frames' ? Math.max(6, (s.count ?? 0) / (s.fps ?? 8) + 2.5) : s.type === 'switch' ? 1.4 + (s.count ?? 0) / (s.fps ?? 8) + 3.5 : Math.min(9, Math.max(4.5, 2.2 + (s.say ?? '').length * 0.045));
let t = 0; for (const s of all) { s.start = t; s.dur = durationOf(s); t += s.dur; }
const total = t;
console.log(`${all.length} scenes, ${total.toFixed(1)} s`);

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.route('https://qaw.render/**', route => {
  const rel = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
  if (rel === 'index.html') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body style="margin:0;background:#000"><canvas id=c width=1920 height=1080></canvas></body>' });
  const file = path.join(dir, rel);
  return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
});
await page.goto('https://qaw.render/index.html');
const samples = []; let avcC = null;
await page.exposeFunction('saveSample', (b64, key, desc) => { samples.push({ data: Buffer.from(b64, 'base64'), key }); if (desc && !avcC) avcC = Buffer.from(desc, 'base64'); });
const encoded = await page.evaluate(async ({ all, total }) => {
  const c = document.getElementById('c'); const g = c.getContext('2d');
  const load = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  for (const s of all) {
    if (s.type === 'split') { s.pageImg = await load(`/${s.id}/page.png`); s.panelImg = await load(`/${s.id}/panel.png`); }
    if (s.type === 'window') s.winImg = await load(`/${s.id}/window.png`);
    if (s.type === 'frames' || s.type === 'switch') {
      s.imgs = []; for (let i = 0; i < s.count; i++) s.imgs.push(await load(`/${s.id}/f-${String(i).padStart(2, '0')}.png`));
      if (s.type === 'switch') s.beforeImg = await load(`/${s.id}/before.png`);
    }
  }
  const steps = all.filter(s => s.type !== 'title');
  const BG = '#0f172a', CARD = '#111827', ACCENT = '#f43f5e', TEXT = '#f8fafc', MUTED = '#94a3b8';
  const rr = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
  const wrap = (text, x, y, maxW, lh) => { const words = String(text).split(' '); let line = ''; for (const w of words) { const test = line ? line + ' ' + w : w; if (g.measureText(test).width > maxW && line) { g.fillText(line, x, y); y += lh; line = w; } else line = test; } if (line) g.fillText(line, x, y); return y + lh; };
  const box = (x, y, w, h, pulse) => { g.save(); g.strokeStyle = ACCENT; g.lineWidth = 5; g.shadowColor = 'rgba(244,63,94,' + (0.5 + 0.4 * pulse) + ')'; g.shadowBlur = 18 + 10 * pulse; rr(x - 6, y - 6, w + 12, h + 12, 10); g.stroke(); g.restore(); };
  const shadowImg = (img, sx, sy, sw, sh, dx, dy, dw, dh) => { g.save(); g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 30; rr(dx, dy, dw, dh, 14); g.fillStyle = '#fff'; g.fill(); g.restore(); g.save(); rr(dx, dy, dw, dh, 14); g.clip(); g.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh); g.restore(); };
  function header(s) {
    const n = steps.indexOf(s) + 1;
    g.fillStyle = ACCENT; rr(48, 34, 190, 54, 27); g.fill();
    g.fillStyle = '#fff'; g.font = '700 28px Segoe UI'; g.textAlign = 'center'; g.fillText(`Step ${n} / ${steps.length}`, 143, 71); g.textAlign = 'left';
    g.fillStyle = TEXT; g.font = '700 44px Segoe UI'; g.fillText(s.title, 262, 76);
    g.fillStyle = '#cbd5e1'; g.font = '400 29px Segoe UI'; wrap(s.say, 50, 134, 1820, 38);
  }
  function drawSplit(s, time) {
    const pulse = (Math.sin(time * 4) + 1) / 2;
    const top = 200, H = 1080 - top - 40;
    const p = s.panelImg, kx = p.width / s.panel.w;           // image px per CSS px
    // Panel: zoom around the highlights (show ~560 CSS px of height).
    const viewH = Math.min(s.panel.h, 560);
    let cy = s.hl.length ? (Math.min(...s.hl.map(r => r.y)) + Math.max(...s.hl.map(r => r.y + r.h))) / 2 : s.panel.h / 2;
    let y0 = Math.max(0, Math.min(s.panel.h - viewH, cy - viewH / 2));
    const zoom = H / viewH, pw = s.panel.w * zoom, px = 1920 - 48 - pw;
    // Page on the left.
    const areaW = px - 48 - 40, k = Math.min(areaW / s.page.width, H / s.page.height);
    const qw = s.page.width * k, qh = s.page.height * k, qx = 48 + (areaW - qw) / 2, qy = top;
    shadowImg(s.pageImg, 0, 0, s.pageImg.width, s.pageImg.height, qx, qy, qw, qh);
    g.fillStyle = MUTED; g.font = '600 22px Segoe UI'; g.fillText('Your website', qx, qy + qh + 30 > 1075 ? qy - 10 : qy + qh + 32);
    shadowImg(p, 0, y0 * kx, p.width, viewH * kx, px, top, pw, H);
    g.fillStyle = MUTED; g.font = '600 22px Segoe UI'; g.textAlign = 'right'; g.fillText('QA Workbench side panel (zoomed)', 1920 - 48, top - 12); g.textAlign = 'left';
    for (const r of s.hl) { const ry = (r.y - y0) * zoom; if (ry + r.h * zoom < 0 || ry > H) continue; box(px + r.x * zoom, top + Math.max(0, ry), Math.min(r.w * zoom, pw - r.x * zoom - 4), Math.min(r.h * zoom, H - Math.max(0, ry)), pulse); }
    for (const r of s.pageHl ?? []) box(qx + r.x * k, qy + r.y * k, r.w * k, r.h * k, pulse);
  }
  function drawWindow(s) {
    // Window screenshots: drop the Windows taskbar at the bottom (the Chrome window is 1020 of ~1100 px).
    const img = s.winImg, ih = img.height > 1050 ? Math.round(img.height * 1015 / 1100) : img.height, top = 200, H = 1080 - top - 40, k = Math.min(1824 / img.width, H / ih);
    shadowImg(img, 0, 0, img.width, ih, (1920 - img.width * k) / 2, top, img.width * k, ih * k);
  }
  // The toolbar icon at 1:1 pixels, zoomed with hard pixel edges (no smoothing), looping through the captured frames.
  function drawFrames(s, time) {
    const idx = Math.floor((time - s.start) * s.fps) % s.imgs.length, img = s.imgs[idx], k = s.zoom ?? 8;
    const w = img.width * k, h = img.height * k, x = (1920 - w) / 2, y = 260;
    g.save(); g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 30; g.fillStyle = '#fff'; g.fillRect(x, y, w, h); g.restore();
    g.imageSmoothingEnabled = false; g.drawImage(img, x, y, w, h); g.imageSmoothingEnabled = true;
    g.fillStyle = MUTED; g.font = '600 24px Segoe UI'; g.textAlign = 'center';
    g.fillText(`Real toolbar, ${img.width} × ${img.height} px area at 1:1, shown ${k}× · frame ${idx + 1} / ${s.imgs.length}`, 960, y + h + 44); g.textAlign = 'left';
  }
  // Before the click (left, still) and the panel right after it (right, animated): the chosen section is shown, the panel does not jump.
  function drawSwitch(s, time) {
    const t = time - s.start, H = 1080 - 200 - 60, img0 = s.beforeImg;
    const idx = t < 1.4 ? -1 : Math.min(s.imgs.length - 1, Math.floor((t - 1.4) * s.fps)), after = idx < 0 ? img0 : s.imgs[idx];
    const k = H / img0.height, w = img0.width * k;
    for (const [i, img, label] of [[0, img0, 'Before the click: scrolled down in the report'], [1, after, idx < 0 ? 'Click: View timeline' : 'After the click: the Timeline starts below the status strip']]) {
      const x = i === 0 ? 960 - 60 - w : 960 + 60;
      shadowImg(img, 0, 0, img.width, img.height, x, 200, w, H);
      g.fillStyle = MUTED; g.font = '600 22px Segoe UI'; g.textAlign = i === 0 ? 'right' : 'left'; g.fillText(label, i === 0 ? x + w : x, 192); g.textAlign = 'left';
    }
  }
  function drawCard(s) {
    const x = 160, y = 250, w = 1600, h = 600;
    g.fillStyle = '#020617'; rr(x, y, w, h, 18); g.fill(); g.strokeStyle = '#334155'; g.lineWidth = 2; g.stroke();
    g.fillStyle = '#1e293b'; rr(x, y, w, 56, 18); g.fill(); for (const [i, col] of ['#ef4444', '#f59e0b', '#22c55e'].entries()) { g.fillStyle = col; g.beginPath(); g.arc(x + 36 + i * 30, y + 28, 9, 0, 7); g.fill(); }
    g.fillStyle = MUTED; g.font = '500 24px Segoe UI'; g.fillText('Windows PowerShell — QA Workbench folder (one time only)', x + 140, y + 37);
    g.font = '600 38px Consolas, monospace'; g.fillStyle = '#4ade80'; g.fillText('PS> ', x + 50, y + 140); g.fillStyle = '#f8fafc'; g.fillText(s.card.command, x + 140, y + 140);
    g.font = '400 28px Consolas, monospace'; g.fillStyle = '#cbd5e1'; let yy = y + 210; for (const l of s.card.output) { yy = wrap(l, x + 50, yy, w - 100, 40); }
  }
  function drawTitle(s) {
    g.fillStyle = ACCENT; g.fillRect(0, 0, 1920, 10);
    g.fillStyle = TEXT; g.font = '700 64px Segoe UI'; g.fillText(s.title, 120, 220);
    g.font = '400 38px Segoe UI'; let y = 330;
    for (const [i, l] of s.lines.entries()) { g.fillStyle = ACCENT; g.beginPath(); g.arc(140, y - 13, 9, 0, 7); g.fill(); g.fillStyle = '#e2e8f0'; g.fillText(l, 170, y); y += 72; void i; }
    g.fillStyle = MUTED; g.font = '400 28px Segoe UI'; wrap(s.sub, 120, Math.max(y + 40, 860), 1680, 38);
  }
  function drawScene(s, time) {
    g.fillStyle = BG; g.fillRect(0, 0, 1920, 1080);
    if (s.type === 'title') drawTitle(s); else { header(s); if (s.type === 'split') drawSplit(s, time); else if (s.type === 'window') drawWindow(s); else if (s.type === 'frames') drawFrames(s, time); else if (s.type === 'switch') drawSwitch(s, time); else drawCard(s); }
  }
  function frame(time) {
    const i = all.findIndex(s => time < s.start + s.dur); const s = all[i === -1 ? all.length - 1 : i];
    drawScene(s, time);
    // Dip through the background colour between scenes (no ghosted text): 0.25 s out, 0.35 s in.
    const into = time - s.start, left = s.start + s.dur - time;
    const dim = i > 0 && into < 0.35 ? 1 - into / 0.35 : (i < all.length - 1 && left < 0.25 ? 1 - left / 0.25 : 0);
    if (dim > 0) { g.globalAlpha = dim; g.fillStyle = BG; g.fillRect(0, 0, 1920, 1080); g.globalAlpha = 1; }
    g.fillStyle = '#1e293b'; g.fillRect(0, 1072, 1920, 8); g.fillStyle = ACCENT; g.fillRect(0, 1072, 1920 * Math.min(1, time / total), 8);
  }
  // Deterministic encode: every frame drawn at an exact time, encoded by Chrome's WebCodecs H.264 encoder; Node writes the MP4 (writeMp4).
  const FPS = 30, frames = Math.ceil(total * FPS);
  const b64 = u => { let s = ''; for (let j = 0; j < u.length; j += 0x8000) s += String.fromCharCode(...u.subarray(j, j + 0x8000)); return btoa(s); };
  const sends = [];
  const enc = new VideoEncoder({ output: (chunk, meta) => { const u = new Uint8Array(chunk.byteLength); chunk.copyTo(u);
    const d = meta?.decoderConfig?.description; sends.push(window.saveSample(b64(u), chunk.type === 'key', d ? b64(new Uint8Array(d instanceof ArrayBuffer ? d : d.buffer)) : null)); }, error: e => { throw e; } });
  enc.configure({ codec: 'avc1.640028', width: 1920, height: 1080, bitrate: 3_000_000, framerate: FPS, avc: { format: 'avc' } });
  for (let f = 0; f < frames; f++) {
    frame(f / FPS);
    const vf = new VideoFrame(c, { timestamp: Math.round(f * 1e6 / FPS), duration: Math.round(1e6 / FPS) });
    enc.encode(vf, { keyFrame: f % (FPS * 2) === 0 }); vf.close();
    while (enc.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 5));
    if (sends.length > 64) await Promise.all(sends.splice(0));
  }
  await enc.flush(); await Promise.all(sends);
  return { fps: FPS, frames };
}, { all: all.map(({ pageImg, ...s }) => s), total });
writeMp4(outFile, samples, avcC, encoded.fps);
console.log(outFile, samples.length + ' frames', (samples.reduce((n, s) => n + s.data.length, 0) / 1e6).toFixed(1) + ' MB');
await browser.close();

/** Minimal progressive MP4 (ISO BMFF) writer for one H.264 video track: ftyp, moov (one sample per chunk), mdat. */
function writeMp4(file, samples, avcC, fps) {
  assertOk(avcC && samples.length && samples[0].key, 'encoder produced no key frame / avcC');
  const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
  const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
  const box = (type, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]); };
  const full = (type, version, flags, ...parts) => box(type, Buffer.from([version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255]), ...parts);
  const W = 1920, H = 1080, timescale = fps * 1000, delta = 1000, n = samples.length, durMs = Math.round(n * 1000 / fps);
  const matrix = Buffer.concat([0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000].map(u32));
  const stsd = full('stsd', 0, 0, u32(1), box('avc1', Buffer.alloc(6), u16(1), Buffer.alloc(16), u16(W), u16(H), u32(0x00480000), u32(0x00480000), u32(0), u16(1),
    Buffer.alloc(32), u16(0x18), u16(0xffff), box('avcC', avcC)));
  const stts = full('stts', 0, 0, u32(1), u32(n), u32(delta));
  const keys = samples.map((s, i) => s.key ? i + 1 : 0).filter(Boolean);
  const stss = full('stss', 0, 0, u32(keys.length), ...keys.map(u32));
  const stsc = full('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1));
  const stsz = full('stsz', 0, 0, u32(0), u32(n), ...samples.map(s => u32(s.data.length)));
  const moovWith = offsets => box('moov',
    full('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(durMs), u32(0x00010000), u16(0x0100), Buffer.alloc(10), matrix, Buffer.alloc(24), u32(2)),
    box('trak',
      full('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(durMs), Buffer.alloc(8), u16(0), u16(0), u16(0), u16(0), matrix, u32(W << 16), u32(H << 16)),
      box('mdia',
        full('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(n * delta), u16(0x55c4), u16(0)),
        full('hdlr', 0, 0, u32(0), Buffer.from('vide'), Buffer.alloc(12), Buffer.from('VideoHandler'), Buffer.alloc(1)),
        box('minf', full('vmhd', 0, 1, Buffer.alloc(8)), box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
          box('stbl', stsd, stts, stss, stsc, stsz, full('stco', 0, 0, u32(n), ...offsets.map(u32)))))));
  const ftyp = box('ftyp', Buffer.from('isom'), u32(512), Buffer.from('isomiso2avc1mp41'));
  const moovSize = moovWith(new Array(n).fill(0)).length;
  let at = ftyp.length + moovSize + 8; const offsets = samples.map(s => { const o = at; at += s.data.length; return o; });
  const mdat = Buffer.concat(samples.map(s => s.data));
  writeFileSync(file, Buffer.concat([ftyp, moovWith(offsets), u32(mdat.length + 8), Buffer.from('mdat'), mdat]));
}
function assertOk(v, m) { if (!v) throw new Error(m); }
