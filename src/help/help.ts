/** Guide navigation. Everything is local: no network, no remote fonts or scripts. One section is shown at a time; the URL hash selects it (help/index.html#api-workspace). */
const sections = [...document.querySelectorAll<HTMLElement>('.guide-section')];
const links = [...document.querySelectorAll<HTMLAnchorElement>('.help-nav a')];
const fallback = 'getting-started';

function show(): void {
  const id = decodeURIComponent(location.hash.slice(1)) || fallback;
  const target = document.getElementById(id);
  const section = target?.closest<HTMLElement>('.guide-section') ?? document.getElementById(fallback)!;
  for (const s of sections) s.classList.toggle('on', s === section);
  for (const a of links) {
    if (a.hash.slice(1) === section.id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  document.title = `${section.querySelector('h2')?.textContent ?? 'Guide'} · QA Workbench guide`;
  document.documentElement.dataset.section = section.id;
  if (target && target !== section) target.scrollIntoView({ block: 'start' }); else window.scrollTo(0, 0);
}
window.addEventListener('hashchange', show);
show();

/** Closing the guide returns to the tab it was opened from (the browser activates the opener tab). The side panel is a separate page and is not touched. */
document.getElementById('close-guide')?.addEventListener('click', () => {
  chrome.tabs.getCurrent().then(tab => { if (tab?.id !== undefined) void chrome.tabs.remove(tab.id); else window.close(); }, () => window.close());
});
export {};
