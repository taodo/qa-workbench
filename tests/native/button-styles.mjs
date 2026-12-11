import assert from 'node:assert/strict';

// Shared by the UI tests (panel and popup): are the buttons recognisable as buttons BEFORE any hover?
//   text vs the button fill >= 4.5:1, the border vs what surrounds the button >= 3:1, the fill differs from the surroundings,
//   hover changes background/border only (same box, same border width, no transform), :focus-visible shows a ring,
//   disabled is clearly different (lower text contrast, not-allowed cursor, no hover change).
const probe = () => {
  const lum = c => { const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
  const surround = el => { for (let e = el.parentElement; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!/rgba\(0, 0, 0, 0\)|transparent/.test(c)) return c; } return 'rgb(255, 255, 255)'; };
  return (b) => {
    const cs = getComputedStyle(b), around = surround(b), r = b.getBoundingClientRect();
    return { text: b.textContent.trim().replace(/\s+/g, ' '), fg: cs.color, bg: cs.backgroundColor, border: cs.borderTopColor, around, borderWidth: cs.borderTopWidth, borderStyle: cs.borderTopStyle,
      textContrast: ratio(cs.color, cs.backgroundColor), borderContrast: ratio(cs.borderTopColor, around), fillContrast: ratio(cs.backgroundColor, around), cursor: cs.cursor,
      transform: cs.transform, outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth, box: [Math.round(r.x * 10) / 10, Math.round(r.y * 10) / 10, Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10], disabled: b.disabled };
  };
};
export const describe = locator => locator.evaluate(new Function('b', `return (${probe.toString()})()(b)`));

/** Resting state: recognisable before hover. `kind` = 'normal' | 'primary' | 'danger'. Returns a one-line summary. */
export async function assertRecognisable(locator, label, kind = 'normal') {
  await locator.scrollIntoViewIfNeeded();
  const d = await describe(locator);
  assert.ok(d.textContrast >= 4.5, `${label}: text contrast ${d.textContrast.toFixed(2)} < 4.5 (${d.fg} on ${d.bg})`);
  assert.ok(d.borderContrast >= 3, `${label}: border contrast ${d.borderContrast.toFixed(2)} < 3 (${d.border} on ${d.around})`);
  assert.notEqual(d.bg, d.around, `${label}: the button fill equals what surrounds it (${d.bg})`);
  assert.ok(parseFloat(d.borderWidth) >= 1 && d.borderStyle === 'solid', `${label}: border ${d.borderWidth} ${d.borderStyle}`);
  if (kind === 'normal') assert.ok(d.fillContrast >= 1.05, `${label}: fill ${d.bg} too close to the surroundings ${d.around} (${d.fillContrast.toFixed(2)})`);
  return `${label}: text ${d.textContrast.toFixed(1)}:1, border ${d.borderContrast.toFixed(1)}:1`;
}

/** Hover: background (or border) changes, nothing about the box does. */
export async function assertHover(page, locator, label) {
  await locator.scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  const before = await describe(locator);
  await locator.hover();
  await page.waitForTimeout(250);
  const during = await describe(locator);
  await page.mouse.move(0, 0);
  assert.ok(during.bg !== before.bg || during.border !== before.border, `${label}: hover changes neither background nor border`);
  assert.deepEqual(during.box, before.box, `${label}: hover moved or resized the button`);
  assert.equal(during.borderWidth, before.borderWidth, `${label}: hover changed the border width`);
  assert.equal(during.transform, before.transform, `${label}: hover uses a transform`);
  return `${label}: hover ${before.bg} -> ${during.bg}, box unchanged`;
}

/** Keyboard focus ring (:focus-visible): a solid outline of at least 2px. */
export async function assertFocusRing(page, locator, label) {
  await locator.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.activeElement?.blur?.());
  let reached = false;
  for (let i = 0; i < 60 && !reached; i++) { await page.keyboard.press('Tab'); reached = await locator.evaluate(b => b === document.activeElement); }
  assert.ok(reached, `${label}: Tab never reached the button`);
  const e = await locator.evaluate(b => { const cs = getComputedStyle(b); return { visible: b.matches(':focus-visible'), style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) }; });
  assert.ok(e.visible, `${label}: reached by keyboard but not :focus-visible`);
  assert.ok(e.style === 'solid' && e.width >= 2, `${label}: focus ring is ${e.style} ${e.width}px`);
  return `${label}: ring ${e.style} ${e.width}px`;
}

/** Disabled: clearly different from enabled (lower text contrast and a different look), not-allowed cursor, no hover change. */
export async function assertDisabled(page, locator, enabledReference, label) {
  await locator.scrollIntoViewIfNeeded();
  const d = await describe(locator);
  assert.equal(d.disabled, true, `${label}: the button is not disabled`);
  assert.equal(d.cursor, 'not-allowed', `${label}: cursor ${d.cursor}`);
  const ref = enabledReference ? await describe(enabledReference) : null;
  if (ref) {
    assert.ok(d.textContrast < ref.textContrast, `${label}: disabled text contrast ${d.textContrast.toFixed(1)} is not below the enabled ${ref.textContrast.toFixed(1)}`);
    assert.ok(d.bg !== ref.bg || d.border !== ref.border || d.borderStyle !== ref.borderStyle, `${label}: disabled looks like enabled`);
  }
  await page.mouse.move(0, 0);
  await locator.hover({ force: true });
  await page.waitForTimeout(250);
  const during = await describe(locator);
  await page.mouse.move(0, 0);
  assert.equal(during.bg, d.bg, `${label}: a disabled button changes on hover`);
  assert.deepEqual(during.box, d.box);
  return `${label}: disabled, cursor not-allowed, text ${d.textContrast.toFixed(1)}:1${ref ? ` (enabled ${ref.textContrast.toFixed(1)}:1)` : ''}`;
}
