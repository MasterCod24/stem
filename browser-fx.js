// Caricato da Playwright in ogni pagina che O.S.C.A.R. apre (--init-script).
// 1) Tutto nella stessa scheda (il server chiude comunque ogni scheda nuova e la riapre nella principale).
// 2) Dice dove O.S.C.A.R. muove il mouse, clicca e scrive, in frazioni della finestra, alla funzione __oscarFx che il server
//    aggiunge alla pagina: mirino, clic e staffe li disegna l'HUD sopra la pagina (navigazione.js). Fino al 30/11 li
//    disegnava questo file dentro la pagina.
(() => {
  if (window.top !== window || window.__oscarFxPronto) return; // non __oscarFx: quello è la funzione del server
  window.__oscarFxPronto = true;

  // --- Una sola pagina: link e moduli restano nella scheda, anche dentro gli shadow root ---
  const keepHere = (e) => {
    const a = e.composedPath().find((n) => n instanceof HTMLAnchorElement && n.href);
    const t = a && (a.getAttribute('target') || document.querySelector('base[target]')?.getAttribute('target'));
    if (t && t !== '_self') a.target = '_self';
  };
  addEventListener('click', keepHere, true);
  addEventListener('auxclick', keepHere, true);
  addEventListener('submit', (e) => { const f = e.target; if (f instanceof HTMLFormElement && f.target && f.target !== '_self') f.target = '_self'; }, true);

  // Un clic su un link che cambia pagina: la navigazione parte 0,3 s dopo, così l'aggancio si vede.
  // Solo se la pagina non l'ha già gestito da sé (defaultPrevented), e sotto l'attesa di Playwright (0,5 s).
  addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.composedPath().find((n) => n instanceof HTMLAnchorElement && n.href);
    if (!a || a.hasAttribute('download') || (a.target && a.target !== '_self')) return;
    const url = new URL(a.href, location.href);
    const samePage = url.origin + url.pathname + url.search === location.origin + location.pathname + location.search;
    if (!/^https?:$/.test(url.protocol) || (samePage && url.hash)) return;
    e.preventDefault();
    setTimeout(() => location.assign(url.href), 300);
  });

  // Il bersaglio: l'elemento che si clicca davvero, non il testo dentro il pulsante
  const BERSAGLIO = 'a, button, input, select, textarea, label, summary, [role=button], [role=link], [role=tab], [role=option], [role=menuitem], [role=checkbox], [onclick]';
  const segnala = (tipo, e) => {
    const o = { tipo };
    if (e) {
      const W = innerWidth || 1, H = innerHeight || 1, n = (v, d) => Math.round((v / d) * 1e4) / 1e4;
      Object.assign(o, { x: n(e.clientX, W), y: n(e.clientY, H), px: Math.round(e.clientX), py: Math.round(e.clientY) });
      const b = e.target instanceof Element ? e.target.closest(BERSAGLIO) || e.target : null, r = b?.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0 && r.width < W * 1.2 && r.height < H * 1.2) Object.assign(o, { bx: n(r.left, W), by: n(r.top, H), bw: n(r.width, W), bh: n(r.height, H) });
    }
    try { window.__oscarFx?.(JSON.stringify(o)); } catch {}
  };
  let ultimoMoto = 0;
  addEventListener('mousemove', (e) => { const t = performance.now(); if (t - ultimoMoto > 50) { ultimoMoto = t; segnala('muovi', e); } }, { capture: true, passive: true });
  addEventListener('mousedown', (e) => segnala('clic', e), { capture: true, passive: true });
  addEventListener('keydown', () => segnala('tasto'), true);
})();
