import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

/** Shared by tests/help-shots.mjs and tests/native-help.mjs: CDP into the real side panel + Windows UI input (tests/native/ui.ps1). */
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export async function until(label, fn, attempts = 150) {
  let last;
  for (let i = 0; i < attempts; i++) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } await sleep(200); }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
export const makeUi = chromePid => (mode, extra = []) => {
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'tests/native/ui.ps1', '-ChromePid', String(chromePid), '-Mode', mode, ...extra];
  let run = spawnSync('powershell', args, { encoding: 'utf8' });
  for (let i = 0; i < 3 && run.status !== 0 && mode === 'action'; i++) { spawnSync('powershell', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 2']); run = spawnSync('powershell', args, { encoding: 'utf8' }); }
  if (run.status !== 0) throw new Error(`ui.ps1 ${mode} failed: ${run.stderr || run.stdout}`);
  return run.stdout.trim();
};

export class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && this.pending.has(m.id)) { const { resolve, reject } = this.pending.get(m.id); this.pending.delete(m.id); m.error ? reject(new Error(m.error.message)) : resolve(m.result); }
  }; }
  static async connect(url) { const ws = new WebSocket(url); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; }); return new Cdp(ws); }
  send(method, params = {}) { const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject })); }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  async clickAt(box) { for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 }); }
  async clickSel(selector, nth = 0) {
    const box = await this.eval(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${nth}]; if (!el || el.disabled) return null;
      el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!box) throw new Error(`No clickable element for ${selector}[${nth}]`);
    await this.clickAt(box);
  }
  async clickWhere(predicateSource, tags = 'button, summary') {
    const box = await this.eval(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(tags)})].find(${predicateSource}); if (!el || el.disabled) return null;
      el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!box) throw new Error(`No clickable element for ${predicateSource}`);
    await this.clickAt(box);
  }
  clickText(text, prefix = false) { return this.clickWhere(`b => b.tagName === 'BUTTON' && (${prefix} ? b.textContent.trim().startsWith(${JSON.stringify(text)}) : b.textContent.trim() === ${JSON.stringify(text)})`); }
  async fill(selector, value, nth = 0) {
    await this.eval(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${nth}]; el.scrollIntoView({ block: 'center' }); el.focus(); el.select?.(); })()`);
    await this.send('Input.insertText', { text: value });
  }
  async setSelect(selector, value) {
    await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  }
  text(sel) { return this.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`); }
  count(sel) { return this.eval(`document.querySelectorAll(${JSON.stringify(sel)}).length`); }
  async setFile(selector, file) {
    const { root } = await this.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await this.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    await this.send('DOM.setFileInputFiles', { nodeId, files: [path.resolve(file)] });
  }
}

/* ---------- screenshots with numbered call-outs ---------- */

const MARK = '#e11d48';
/** Rendered with a headless Chromium page: the raw crop with highlight boxes and numbered badges drawn over it. No image library needed. */
export async function annotatePng(rawBase64, width, height, marks, outFile, scale) {
  const browser = await chromium.launch({ channel: 'chromium', executablePath: chromium.executablePath() });
  try {
    const page = await browser.newPage({ viewport: { width: Math.ceil(width * scale), height: Math.ceil(height * scale) } });
    const boxes = marks.map(m => {
      const x = m.x * scale, y = m.y * scale, w = m.w * scale, h = m.h * scale;
      const bx = Math.max(2, x - 4), by = Math.max(2, y - 4);
      const bw = Math.min(width * scale - 2, x + w + 4) - bx, bh = Math.min(height * scale - 2, y + h + 4) - by;
      const bd = Math.max(2, Math.round(scale * 1.25));
      const bs = Math.round(scale * 8.5);
      const lx = Math.min(Math.max(2, bx - bs * 0.7), width * scale - bs * 2 - 2), ly = Math.max(2, by - bs * 0.7);
      return `<div style="position:absolute;left:${bx}px;top:${by}px;width:${bw}px;height:${bh}px;border:${bd}px solid ${MARK};border-radius:${scale * 4}px;box-shadow:0 0 0 ${scale}px rgba(255,255,255,.85)"></div>
<div style="position:absolute;left:${lx}px;top:${ly}px;width:${bs * 2}px;height:${bs * 2}px;border-radius:50%;background:${MARK};color:#fff;font:700 ${Math.round(bs * 1.15)}px/${bs * 2}px system-ui,Segoe UI,sans-serif;text-align:center;box-shadow:0 ${scale}px ${scale * 3}px rgba(0,0,0,.45);border:${scale}px solid #fff;box-sizing:border-box">${m.n}</div>`;
    }).join('');
    await page.setContent(`<body style="margin:0"><div style="position:relative;width:${width * scale}px;height:${height * scale}px"><img id="i" src="data:image/png;base64,${rawBase64}" style="display:block;width:100%;height:100%">${boxes}</div></body>`);
    await page.waitForFunction(() => document.getElementById('i').complete);
    mkdirSync(path.dirname(outFile), { recursive: true });
    await page.locator('div').first().screenshot({ path: outFile });
  } finally { await browser.close(); }
}

/**
 * shotter(panel, outDir, scale): shot(name, { region, marks, pad }) crops the real side-panel target.
 * `region` / each mark: a CSS selector, or { sel, nth, text } (text = innerText contains). `region` may be an array: their union is cropped.
 * Full panel width is always kept so every image reads like the panel.
 */
export function shotter(panel, outDir, scale = 2, log = () => {}) {
  const find = `(spec) => { const s = typeof spec === 'string' ? { sel: spec } : spec;
    let list = [...document.querySelectorAll(s.sel)]; if (s.text) list = list.filter(e => e.innerText.includes(s.text));
    return list[s.nth ?? 0] ?? null; }`;
  const rect = spec => panel.eval(`(() => { const find = ${find}; const e = find(${JSON.stringify(spec)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  return async function shot(name, { region, marks = [], pad = 8, noScroll = false, unclip = [] } = {}) {
    const specs = Array.isArray(region) ? region : [region];
    // Scroll boxes (timeline list, findings list) would cut the card at their edge: show their full content for this crop only.
    const restore = await panel.eval(`(() => { const saved = []; for (const sel of ${JSON.stringify(unclip)}) for (const e of document.querySelectorAll(sel)) { saved.push([e, e.style.cssText]); e.style.overflow = 'visible'; e.style.height = 'auto'; e.style.maxHeight = 'none'; e.style.flex = 'none'; } window.__unclip = saved; return saved.length; })()`);
    if (!noScroll) await panel.eval(`(() => { const find = ${find}; const e = find(${JSON.stringify(specs[0])}); e?.scrollIntoView({ block: 'start' }); })()`);
    const keepStrip = specs.some(s => /strip|.head|nav.views/.test(typeof s === 'string' ? s : s.sel));
    await panel.eval(`(() => { const s = document.querySelector('[data-testid=strip]'); if (s) s.style.visibility = ${keepStrip ? "''" : "'hidden'"}; })()`);
    await sleep(350);
    const rects = [];
    for (const s of specs) { const r = await rect(s); if (!r) throw new Error(`${name}: region not found: ${JSON.stringify(s)}`); rects.push(r); }
    const top = Math.min(...rects.map(r => r.y)) - pad;
    const bottom = Math.max(...rects.map(r => r.y + r.h)) + pad;
    const vp = await panel.eval(`({ w: innerWidth, h: innerHeight })`);
    const y0 = Math.max(0, top), y1 = Math.min(vp.h, bottom);
    const found = [];
    for (const [i, m] of marks.entries()) { const r = await rect(m); if (!r) throw new Error(`${name}: mark ${i + 1} not found: ${JSON.stringify(m)}`); found.push({ n: i + 1, x: r.x, y: r.y - y0, w: r.w, h: r.h }); }
    const { data } = await panel.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: y0, width: vp.w, height: y1 - y0, scale: 1 } });
    const out = path.join(outDir, `${name}.png`);
    await annotatePng(data, vp.w, y1 - y0, found, out, scale);
    await panel.eval(`(() => { const s = document.querySelector('[data-testid=strip]'); if (s) s.style.visibility = ''; })()`);
    await panel.eval(`(() => { for (const [e, css] of window.__unclip ?? []) e.style.cssText = css; window.__unclip = []; })()`);
    log(`${name}: ${vp.w}x${Math.round(y1 - y0)} CSS px, ${found.length} call-outs`);
    return out;
  };
}
