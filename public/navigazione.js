// navigazione.js — il browser a schermo intero (design «O.S.C.A.R. · Navigazione a schermo intero» di Tony, 29/11). Ogni
// forma è calcolata e ogni moto segue un'equazione:
//   - la pagina è luce: la carta non emette (E = 1 − L), l'inchiostro sì, e la luce ciano si espone come una pellicola,
//     I = 1 − e^(−k·c) con k = 4·E^1,3; vignettatura cos⁴θ, 60% agli angoli. È uno shader sullo screencast;
//   - entra con un fronte d'onda che parte dal nucleo a velocità costante (la pagina intera in 0,54 s), coi raggi del
//     proiettore (densità ∝ 1/r², si spengono in 0,15 s); esce col fronte che torna indietro;
//   - il mirino corre su due molle «corpo» con una scia di fosforo; il clic è un'onda smorzata a due creste e quattro
//     staffe che si chiudono sul bersaglio; il filo d'attenzione dal nucleo al mirino segue l'equazione delle onde;
//   - leggere la pagina è un foglio di luce gaussiano; senza fotogrammi la pagina si spegne come un fosforo senza fascio.
// Le posizioni dei clic arrivano dalla pagina di Google (browser-fx.js → server → evento «fx»), in frazioni della pagina.
import { molla, MOTO } from './fisica.js';

const VERBI = { navigate: 'APRO', navigate_back: 'TORNO INDIETRO', click: 'CLICCO', type: 'SCRIVO', fill_form: 'COMPILO',
  snapshot: 'LEGGO LA PAGINA', take_screenshot: 'GUARDO', press_key: 'PREMO', hover: 'INDICO', select_option: 'SCELGO',
  wait_for: 'ATTENDO', evaluate: 'ANALIZZO', drag: 'TRASCINO', find: 'CERCO NELLA PAGINA', tabs: 'SCHEDE' };
const VISIBILI = new Set(['navigate', 'navigate_back', 'click', 'type', 'press_key', 'select_option', 'fill_form', 'drag']); // cambiano la pagina
const T_FRONTE = 0.54;   // la pagina intera, come l'ultima scheda del report
const T_RAGGI = 0.15, T_FOSFORO = 1.2, FONDO = 0.18, T_SPIA = 0.25;
const SENZA_SEGNALE = 3000; // ms: un'azione che cambia la pagina e nessun fotogramma dopo, o nessun fotogramma dall'apertura
const ANGOLO = (1 / Math.sqrt(0.6) - 1) ** 0.5; // cos⁴θ = 0,6 all'angolo: tan θ = 0,539

const VS = 'attribute vec2 p; varying vec2 uv; void main() { uv = vec2(p.x * .5 + .5, .5 - p.y * .5); gl_Position = vec4(p, 0., 1.); }';
const FS = `precision highp float; varying vec2 uv; uniform sampler2D pag; uniform float olo, luce, R, f; uniform vec2 dim, centro, img0, img1;
void main() {
  vec2 q = uv * dim, t = (q - img0) / (img1 - img0);
  if (t.x < 0. || t.y < 0. || t.x > 1. || t.y > 1.) { gl_FragColor = vec4(0., 0., 0., 1.); return; }
  vec3 c = texture2D(pag, t).rgb;
  float E = clamp(1. - dot(c, vec3(.2126, .7152, .0722)), 0., 1.);
  c = mix(c, 1. - exp(-4. * pow(E, 1.3) * vec3(.2431, .902, 1.)), olo);
  vec2 d = q - dim * .5; float r2 = dot(d, d) / (f * f), vig = 1. / ((1. + r2) * (1. + r2));
  float fr = R < 0. ? 1. : clamp((R + 1.5 - length(q - centro)) / 1.5, 0., 1.);
  gl_FragColor = vec4(c * vig * fr * luce, 1.);
}`;

export function createNavigazione({ el, anchor }) {
  const $ = (s) => el.querySelector(s);
  const tela = $('.nav-pagina'), luce = $('.nav-luce'), staffe = [...el.querySelectorAll('.nav-staffa')];
  const verboEl = $('.nav-verbo'), detEl = $('.nav-det'), flussoEl = $('.nav-flusso'), spiaEl = $('.nav-spia');
  const assEl = $('.nav-assente'), etaEl = $('.nav-eta');
  let olo = localStorage.getItem('oscar-colori') !== 'veri';

  // ---------- La pagina: WebGL, ridisegnata solo quando cambia qualcosa ----------
  const gl = tela.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false });
  let U = null, tex = null;
  if (gl) {
    const sh = (tipo, src) => { const s = gl.createShader(tipo); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    U = Object.fromEntries(['olo', 'luce', 'R', 'f', 'dim', 'centro', 'img0', 'img1'].map((n) => [n, gl.getUniformLocation(pr, n)]));
    tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(3));
  }
  const cx2 = luce.getContext('2d');

  // ---------- Stato ----------
  let aperta = false, visibile = false, fase = 'chiusa', tA = 0, tU = 0, origine = { x: 0, y: 0 }, G = null, R = -1, rMax = 1, cF = 1;
  let imgW = 0, imgH = 0, ultimoFot = -1e9, fotogrammi = [], conn = 'spento', perso = false, ctrl = null, assenteDa = 0, ultimaVisibile = -1e9;
  let entrataMs = null, sporca = true, lucePagina = 1, pr = 1, ultimoVerbo = '', scan = null, ultimoMoto = -1e9, eraViva = false, etichetta = '';
  const mx = molla(0, MOTO.corpo), my = molla(0, MOTO.corpo), ma = molla(0, MOTO.lieve);
  let scia = [], onde = [], ganci = [], attese = [];
  const NF = 42, filo = { x: new Float64Array(NF), y: new Float64Array(NF), vx: new Float64Array(NF), vy: new Float64Array(NF), k: (6 * (NF - 1)) ** 2, g: 6, init: false, a: null, b: null };

  function geometria() {
    const W = innerWidth, H = innerHeight, pag = { x: 24, y: 56, w: W - 48, h: Math.max(200, H - 212) };
    const asp = imgW && imgH ? imgW / imgH : pag.w / pag.h;
    let w = pag.w, h = w / asp;
    if (h > pag.h) { h = pag.h; w = h * asp; }
    return { W, H, pag, img: { x: pag.x + (pag.w - w) / 2, y: pag.y + (pag.h - h) / 2, w, h }, porto: { x: 110, y: H - 80, r: 76 } };
  }
  function adatta() {
    G = geometria();
    pr = Math.min(window.devicePixelRatio || 1, 2);
    Object.assign(tela.style, { left: `${G.pag.x}px`, top: `${G.pag.y}px`, width: `${G.pag.w}px`, height: `${G.pag.h}px` });
    tela.width = Math.round(G.pag.w * Math.min(pr, 1.5)); tela.height = Math.round(G.pag.h * Math.min(pr, 1.5));
    luce.width = Math.round(G.W * pr); luce.height = Math.round(G.H * pr);
    const { x, y, w, h } = G.img, L = 12;
    [[x, y], [x + w - L, y], [x, y + h - L], [x + w - L, y + h - L]].forEach(([sx, sy], i) => { staffe[i].style.transform = `translate(${sx}px, ${sy}px)`; });
    const ang = [[G.img.x, G.img.y], [G.img.x + G.img.w, G.img.y], [G.img.x, G.img.y + G.img.h], [G.img.x + G.img.w, G.img.y + G.img.h]];
    rMax = Math.max(...ang.map(([ax, ay]) => Math.hypot(ax - origine.x, ay - origine.y))); cF = rMax / T_FRONTE;
    sporca = true;
  }
  addEventListener('resize', () => { if (visibile) adatta(); });

  function disegnaPagina() {
    sporca = false;
    if (!gl) return;
    gl.viewport(0, 0, tela.width, tela.height);
    const i = G.img, p = G.pag;
    gl.uniform1f(U.olo, olo ? 1 : 0); gl.uniform1f(U.luce, lucePagina); gl.uniform1f(U.R, R >= 1e4 ? -1 : R);
    gl.uniform1f(U.f, Math.hypot(p.w, p.h) / 2 / ANGOLO);
    gl.uniform2f(U.dim, p.w, p.h); gl.uniform2f(U.centro, origine.x - p.x, origine.y - p.y);
    gl.uniform2f(U.img0, i.x - p.x, i.y - p.y); gl.uniform2f(U.img1, i.x - p.x + i.w, i.y - p.y + i.h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // ---------- Lo screencast: MJPEG letto a mano, così ogni fotogramma ha la sua ora ----------
  const CRLF2 = [13, 10, 13, 10], dec = new TextDecoder();
  const trova = (b) => { for (let i = 0, n = Math.min(b.length - 3, 512); i < n; i++) if (b[i] === 13 && b[i + 1] === 10 && b[i + 2] === 13 && b[i + 3] === 10) return i; return -1; };
  let inAttesa = null, decodifico = false;
  async function decodifica() { // conta solo l'ultimo: un fotogramma arrivato mentre si decodifica il precedente lo sostituisce
    decodifico = true;
    while (inAttesa) {
      const b = inAttesa; inAttesa = null;
      try {
        const bm = await createImageBitmap(new Blob([b], { type: 'image/jpeg' }));
        if (gl) { gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, bm); }
        const cambia = bm.width !== imgW || bm.height !== imgH;
        imgW = bm.width; imgH = bm.height; bm.close();
        ultimoFot = performance.now(); fotogrammi.push(ultimoFot); sporca = true; perso = false;
        if (cambia && visibile) adatta();
      } catch {}
    }
    decodifico = false;
  }
  async function collega() {
    const c = (ctrl = new AbortController()), prova = performance.now();
    conn = 'collego';
    try {
      const r = await fetch('/api/screen', { signal: c.signal, cache: 'no-store' });
      if (!r.ok || !r.body) throw new Error('niente');
      conn = 'aperta';
      const rd = r.body.getReader();
      let b = new Uint8Array(0);
      for (;;) {
        const { value, done } = await rd.read();
        if (done) break;
        const n = new Uint8Array(b.length + value.length); n.set(b); n.set(value, b.length); b = n;
        for (;;) {
          const i = trova(b);
          if (i < 0) { if (b.length > 512) b = new Uint8Array(0); break; }
          const m = /content-length:\s*(\d+)/i.exec(dec.decode(b.subarray(0, i)));
          if (!m) { b = b.subarray(i + 4); continue; }
          const fine = i + 4 + Number(m[1]);
          if (b.length < fine) break;
          inAttesa = b.slice(i + 4, fine); b = b.subarray(fine);
          if (!decodifico) decodifica();
        }
      }
    } catch {}
    if (c.signal.aborted) return;
    conn = 'persa'; perso = true; // riprova ogni 2 s, finché il browser è aperto; perso resta fino al primo fotogramma
    setTimeout(() => { if (aperta && ctrl === c) collega(); }, Math.max(0, 2000 - (performance.now() - prova)));
  }

  // ---------- Aprire e chiudere ----------
  function apri(da) {
    if (aperta) return;
    aperta = visibile = true; fase = 'entrata'; tA = performance.now();
    origine = { x: da?.x ?? innerWidth / 2, y: da?.y ?? innerHeight * 0.39 };
    adatta(); R = 0; entrataMs = null; lucePagina = 1; assenteDa = 0; scan = null; onde = []; ganci = []; attese = []; scia = []; filo.init = false;
    ma.salta(0); mx.salta(G.img.x + G.img.w / 2); my.salta(G.img.y + G.img.h / 2);
    ultimoVerbo = ''; scrivi(verboEl, 'APRO'); scrivi(detEl, '');
    el.classList.add('aperta'); el.classList.toggle('veri', !olo);
    ctrl?.abort(); perso = false; collega(); // riaperto mentre usciva: il flusso di prima si chiude
  }
  function chiudi(subito) {
    if (!visibile) return;
    if (aperta) { aperta = false; fase = 'uscita'; tU = performance.now(); }
    if (subito) spegni();
  }
  function spegni() {
    aperta = visibile = false; fase = 'chiusa';
    ctrl?.abort(); ctrl = null; conn = 'spento'; perso = false;
    el.classList.remove('aperta', 'senza');
    cx2.setTransform(1, 0, 0, 1, 0, 0); cx2.clearRect(0, 0, luce.width, luce.height); eraViva = false;
  }

  // ---------- Quello che fa O.S.C.A.R. ----------
  const scrivi = (e, t) => { if (e.textContent !== t) e.textContent = t; };
  function azione(name, detail) {
    ultimoVerbo = name;
    scrivi(verboEl, VERBI[name] || String(name).replace(/_/g, ' ').toUpperCase());
    scrivi(detEl, detail ? `· ${detail}` : '');
    const ora = performance.now();
    if (name === 'snapshot') scan = { t0: ora };
    if (VISIBILI.has(name)) ultimaVisibile = ora;
    if (name === 'navigate' || name === 'navigate_back') ganci = [];
  }
  function pagina(host) { if (ultimoVerbo === 'navigate' || !ultimoVerbo) scrivi(detEl, `· ${host}`); }
  const fra = (v) => (Number.isFinite(v) ? Math.min(1.5, Math.max(-0.5, v)) : null);
  function fx(e) { // dalla pagina: frazioni della finestra di Google
    if (!visibile || !G) return;
    const x = fra(e.x), y = fra(e.y);
    if (x === null || y === null) return;
    const ora = performance.now(), X = G.img.x + x * G.img.w, Y = G.img.y + y * G.img.h;
    const bx = fra(e.bx), by = fra(e.by), bw = fra(e.bw), bh = fra(e.bh);
    const r = bx !== null && by !== null && bw > 0 && bh > 0 && bw < 1.2 && bh < 1.2 ? { x: G.img.x + bx * G.img.w, y: G.img.y + by * G.img.h, w: bw * G.img.w, h: bh * G.img.h } : null;
    if (e.tipo === 'tasto') { pizzica(70); ultimoMoto = ora; ma.verso(1); return; }
    const lontano = Math.hypot(X - mx.x, Y - my.x) > 2 && ma.x > 0.05;
    mx.verso(X); my.verso(Y); ma.verso(1); ultimoMoto = ora;
    if (ma.x < 0.05) { mx.salta(X); my.salta(Y); } // spento: riappare sul bersaglio, non vola dal punto vecchio
    etichetta = `X ${Math.round(Number(e.px) || 0)}  Y ${Math.round(Number(e.py) || 0)}`;
    const dopo = ora + (lontano ? 300 : 0); // il clic parte quando il mirino è arrivato
    if (e.tipo === 'clic') attese.push({ t: dopo, fn: () => { onde.push({ x: X, y: Y, t0: performance.now() }); if (r) ganci.push({ r, t0: performance.now(), m: molla(1).verso(0), fisso: false }); pizzica(260); } });
    else if (e.tipo === 'muovi' && ultimoVerbo === 'hover' && r) attese.push({ t: dopo, fn: () => { ganci = ganci.filter((g) => !g.fisso); ganci.push({ r, t0: performance.now(), m: molla(1).verso(0), fisso: true }); } });
  }
  function pizzica(forza) { // un colpo al filo vicino al mirino: l'onda torna verso il nucleo
    if (!filo.init) return;
    const N = NF, dx = filo.x[N - 1] - filo.x[0], dy = filo.y[N - 1] - filo.y[0], l = Math.hypot(dx, dy) || 1;
    filo.vx[N - 3] += (-dy / l) * forza; filo.vy[N - 3] += (dx / l) * forza;
  }
  function colori(veri) { olo = !veri; try { localStorage.setItem('oscar-colori', veri ? 'veri' : 'olo'); } catch {} el.classList.toggle('veri', veri); sporca = true; }

  // ---------- Un passo: dal ciclo dell'HUD ----------
  let costo = [], costoMax = 0; // ms di CPU a fotogramma col browser aperto (il lavoro della GPU non c'è)
  function passo(dt) {
    if (!visibile) return;
    const t0 = performance.now();
    passoVero(dt);
    const c = performance.now() - t0; costo.push(c); if (costo.length > 240) costo.shift(); costoMax = Math.max(costoMax, c);
  }
  function passoVero(dt) {
    const ora = performance.now();
    // il fronte: avanti a velocità costante entrando, indietro uscendo
    if (fase === 'entrata') { const r = cF * (ora - tA) / 1000; if (r >= rMax + 2) { fase = 'regime'; R = 1e4; entrataMs = Math.round(ora - tA); } else R = r; sporca = true; }
    else if (fase === 'uscita') { R = Math.max(0, Math.min(rMax, R >= 1e4 ? rMax : R) - cF * dt); sporca = true; if (R <= 0) { spegni(); return; } }
    // senza segnale: niente fotogrammi dall'apertura, lo stream perso, o un'azione che cambia la pagina senza fotogrammi dopo
    const senza = fase !== 'uscita' && (perso || (ultimoFot < tA && ora - tA > SENZA_SEGNALE * 0.8) || (ultimaVisibile > ultimoFot && ultimaVisibile > tA && ora - ultimaVisibile > SENZA_SEGNALE));
    if (senza && !assenteDa) { assenteDa = ora; el.classList.add('senza'); }
    else if (!senza && assenteDa) { assenteDa = 0; el.classList.remove('senza'); }
    const B = assenteDa ? FONDO + (1 - FONDO) * Math.exp(-(ora - assenteDa) / 1000 / T_FOSFORO) : 1;
    if (Math.abs(B - lucePagina) > 0.002 || (B === 1 && lucePagina !== 1)) { lucePagina = B; sporca = true; }
    if (sporca) disegnaPagina();
    // le scritte: il flusso e l'età dell'ultimo fotogramma
    fotogrammi = fotogrammi.filter((t) => ora - t < 1000);
    scrivi(flussoEl, `SCREENCAST ${imgW || '—'} × ${imgH || '—'} · JPEG 70 · ${assenteDa ? 'NESSUN FOTOGRAMMA' : fotogrammi.length ? `${fotogrammi.length} FPS` : 'FERMA'}`);
    if (assenteDa) scrivi(etaEl, ultimoFot > 0 ? `ULTIMO FOTOGRAMMA ${((ora - ultimoFot) / 1000).toFixed(1).replace('.', ',')} S FA · RICOLLEGO` : 'NESSUN FOTOGRAMMA · RICOLLEGO');
    // la spia: si accende a ogni fotogramma e decade; senza segnale arancione, un tentativo ogni 2 s
    const b = assenteDa ? 0.25 + 0.6 * Math.exp(-(((ora - assenteDa) / 1000) % 2) / T_SPIA) : 0.3 + 0.7 * Math.exp(-(ora - ultimoFot) / 1000 / T_SPIA);
    const bs = b.toFixed(2); if (spiaEl.style.opacity !== bs) spiaEl.style.opacity = bs;
    // le molle e il filo
    while (attese.length && attese[0].t <= ora) attese.shift().fn();
    if (ora - ultimoMoto > 2500) ma.verso(0); // come faceva il mirino nella pagina
    mx.passo(dt); my.passo(dt); ma.passo(dt);
    for (const g of ganci) g.m.passo(dt);
    const at = anchor();
    passoFilo(dt, at);
    disegnaLuce(ora, at);
  }

  function passoFilo(dt, at) {
    const N = NF, F = filo, th = Math.atan2(my.x - at.y, mx.x - at.x), Rn = at.R ?? at.r * 1.5;
    const ax = at.x + Rn * Math.cos(th), ay = at.y + Rn * Math.sin(th), bx = mx.x, by = my.x;
    if (!F.init) {
      if (ma.x < 0.02) return;
      F.init = true;
      for (let i = 0; i < N; i++) { const f = i / (N - 1); F.x[i] = ax + (bx - ax) * f; F.y[i] = ay + (by - ay) * f; F.vx[i] = F.vy[i] = 0; }
      F.a = [ax, ay]; F.b = [bx, by];
    }
    const n = Math.max(1, Math.ceil(dt * 480)), h = dt / n; // ω_max·h = 2·6·41/480 ≈ 1,03 < 2: stabile
    for (let s = 0; s < n; s++) {
      const f = (s + 1) / n;
      F.x[0] = F.a[0] + (ax - F.a[0]) * f; F.y[0] = F.a[1] + (ay - F.a[1]) * f;
      F.x[N - 1] = F.b[0] + (bx - F.b[0]) * f; F.y[N - 1] = F.b[1] + (by - F.b[1]) * f;
      for (let i = 1; i < N - 1; i++) {
        F.vx[i] += (F.k * (F.x[i + 1] - 2 * F.x[i] + F.x[i - 1]) - 2 * F.g * F.vx[i]) * h;
        F.vy[i] += (F.k * (F.y[i + 1] - 2 * F.y[i] + F.y[i - 1]) - 2 * F.g * F.vy[i]) * h;
      }
      for (let i = 1; i < N - 1; i++) { F.x[i] += F.vx[i] * h; F.y[i] += F.vy[i] * h; }
    }
    F.a = [ax, ay]; F.b = [bx, by];
  }

  // ---------- La luce sopra la pagina: si disegna solo se c'è qualcosa da disegnare ----------
  function disegnaLuce(ora, at) {
    const t = (ms) => (ora - ms) / 1000;
    onde = onde.filter((o) => t(o.t0) < 1);
    ganci = ganci.filter((g) => g.fisso || t(g.t0) < 2.2);
    if (scan && t(scan.t0) > 1.9) scan = null;
    const raggi = (fase === 'entrata' || (fase === 'regime' && t(tA) < 0.8)) && Math.exp(-t(tA) / T_RAGGI) > 0.02;
    const viva = raggi || fase === 'entrata' || fase === 'uscita' || scan || onde.length || ganci.length || ma.x > 0.02;
    if (!viva && !eraViva) return;
    eraViva = !!viva;
    const c = cx2;
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, luce.width, luce.height);
    if (!viva) return;
    c.setTransform(pr, 0, 0, pr, 0, 0); c.globalCompositeOperation = 'lighter';
    const I = G.img, ang = [[I.x, I.y], [I.x + I.w, I.y], [I.x, I.y + I.h], [I.x + I.w, I.y + I.h]];
    if (raggi) { // i raggi del proiettore: densità ∝ 1/r²
      const f = Math.exp(-t(tA) / T_RAGGI), O = origine;
      c.lineWidth = 1;
      for (const [x, y] of ang) {
        const L = Math.hypot(x - O.x, y - O.y), g = c.createLinearGradient(O.x, O.y, x, y);
        for (const r of [0, 30, 60, 90, 140, 220, 360, 600]) { if (r >= L) break; g.addColorStop(r / L, `rgba(182, 248, 255, ${(0.85 * f * Math.min(1, (60 / Math.max(r, 1)) ** 2)).toFixed(3)})`); }
        g.addColorStop(1, 'rgba(182, 248, 255, 0)');
        c.strokeStyle = g; c.beginPath(); c.moveTo(O.x, O.y); c.lineTo(x, y); c.stroke();
      }
    }
    if ((fase === 'entrata' || fase === 'uscita') && R > 0 && R < 1e4) { // il fronte: dietro, il fosforo eccitato decade in 0,12 s
      const O = origine, L = cF * 0.12, r0 = Math.max(0, R - 3 * L);
      c.save(); c.beginPath(); c.rect(I.x, I.y, I.w, I.h); c.clip();
      const g = c.createRadialGradient(O.x, O.y, r0, O.x, O.y, R);
      for (let i = 0; i <= 6; i++) { const f = i / 6, d = (1 - f) * (R - r0); g.addColorStop(f, `rgba(62, 230, 255, ${(0.22 * Math.exp(-d / L)).toFixed(3)})`); }
      c.fillStyle = g; c.beginPath(); c.arc(O.x, O.y, R, 0, 2 * Math.PI); c.fill();
      c.strokeStyle = 'rgba(62, 230, 255, .18)'; c.lineWidth = 7; c.stroke();
      c.strokeStyle = 'rgba(210, 248, 255, .9)'; c.lineWidth = 1.5; c.stroke();
      c.restore();
    }
    if (scan) { // leggere la pagina: un foglio di luce gaussiano (σ 22 px) a velocità costante, la pagina in 0,9 s
      const v = I.h / 0.9, te = t(scan.t0), y = I.y + v * te, sig = 22, coda = v * 0.35, top = y - 3 * coda, bot = y + 3 * sig;
      const A = olo ? 0.2 : 0.14, col = olo ? '62, 230, 255' : '30, 200, 255';
      c.save(); c.beginPath(); c.rect(I.x, I.y, I.w, I.h); c.clip();
      const g = c.createLinearGradient(0, top, 0, bot);
      for (let i = 0; i <= 14; i++) { const d = y - (top + ((bot - top) * i) / 14); g.addColorStop(i / 14, `rgba(${col}, ${(A * Math.exp(-((d / sig) ** 2)) + (d >= 0 ? A * 0.4 * Math.exp(-d / coda) : 0)).toFixed(3)})`); }
      c.fillStyle = g; c.fillRect(I.x, top, I.w, bot - top);
      if (te <= 0.9) { c.fillStyle = `rgba(210, 248, 255, ${olo ? 0.55 : 0.7})`; c.fillRect(I.x, y, I.w, 1); }
      c.restore();
    }
    c.globalCompositeOperation = olo ? 'lighter' : 'source-over';
    const ciano = olo ? '62, 230, 255' : '30, 200, 255', ghiaccio = olo ? '210, 248, 255' : '230, 248, 255', scuro = (a) => `rgba(0, 18, 40, ${a.toFixed(3)})`;
    const af = ma.x * 0.55; // il filo d'attenzione
    if (af > 0.02 && filo.init) {
      c.beginPath(); c.moveTo(filo.x[0], filo.y[0]); for (let i = 1; i < NF; i++) c.lineTo(filo.x[i], filo.y[i]);
      if (!olo) { c.strokeStyle = scuro(af * 0.5); c.lineWidth = 3; c.stroke(); }
      c.strokeStyle = `rgba(62, 230, 255, ${af.toFixed(3)})`; c.lineWidth = 1; c.stroke();
      c.fillStyle = `rgba(62, 230, 255, ${Math.min(1, af * 1.6).toFixed(3)})`; c.beginPath(); c.arc(filo.x[0], filo.y[0], 1.8, 0, 2 * Math.PI); c.fill();
    }
    for (const g of ganci) { // quattro staffe che si chiudono sul bersaglio con la molla «corpo», da 16 px a 0
      const eta = t(g.t0), o = 16 * g.m.x, a = g.fisso ? 0.85 : eta < 0.9 ? 1 : Math.exp(-(eta - 0.9) / 0.25);
      if (a < 0.02) continue;
      const x0 = g.r.x - o - 4, y0 = g.r.y - o - 4, x1 = g.r.x + g.r.w + o + 4, y1 = g.r.y + g.r.h + o + 4, L = 12;
      c.beginPath();
      c.moveTo(x0, y0 + L); c.lineTo(x0, y0); c.lineTo(x0 + L, y0); c.moveTo(x1 - L, y0); c.lineTo(x1, y0); c.lineTo(x1, y0 + L);
      c.moveTo(x1, y1 - L); c.lineTo(x1, y1); c.lineTo(x1 - L, y1); c.moveTo(x0 + L, y1); c.lineTo(x0, y1); c.lineTo(x0, y1 - L);
      if (!olo) { c.strokeStyle = scuro(0.55 * a); c.lineWidth = 3.5; c.stroke(); }
      c.strokeStyle = `rgba(${olo ? ghiaccio : ciano}, ${a.toFixed(3)})`; c.lineWidth = 1.5; c.stroke();
    }
    for (const o of onde) { // il clic: A = e^(−t/τ)/√(1 + r/r₀), c 420 px/s, λ 18 px, τ 0,25 s: due creste
      const eta = t(o.t0), env = Math.exp(-eta / 0.25), fl = Math.exp(-eta / 0.06);
      if (fl > 0.02) {
        const g = c.createRadialGradient(o.x, o.y, 0, o.x, o.y, 16);
        g.addColorStop(0, `rgba(230, 250, 255, ${(0.9 * fl).toFixed(3)})`); g.addColorStop(1, 'rgba(230, 250, 255, 0)');
        c.fillStyle = g; c.beginPath(); c.arc(o.x, o.y, 16, 0, 2 * Math.PI); c.fill();
      }
      for (let n = 0; n < 2; n++) {
        const r = 420 * eta - 18 * n, A = r > 0 ? env / Math.sqrt(1 + r / 8) : 0;
        if (A < 0.015) continue;
        c.beginPath(); c.arc(o.x, o.y, r, 0, 2 * Math.PI);
        if (!olo) { c.strokeStyle = scuro(Math.min(0.55, A)); c.lineWidth = 3.5; c.stroke(); }
        c.strokeStyle = `rgba(${olo ? ghiaccio : ciano}, ${Math.min(1, 1.6 * A).toFixed(3)})`; c.lineWidth = 1.5; c.stroke();
      }
    }
    const a = ma.x, x = mx.x, y = my.x; // il mirino, con la scia di fosforo (τ 0,12 s)
    scia.push([x, y, ora]); while (scia.length && ora - scia[0][2] > 500) scia.shift();
    if (a > 0.02) {
      c.lineWidth = 2;
      for (let i = 1; i < scia.length; i++) {
        const f = a * Math.exp(-(ora - scia[i][2]) / 120);
        if (f < 0.03 || Math.hypot(scia[i][0] - scia[i - 1][0], scia[i][1] - scia[i - 1][1]) < 0.5) continue;
        c.strokeStyle = `rgba(${ciano}, ${(0.6 * f).toFixed(3)})`; c.beginPath(); c.moveTo(scia[i - 1][0], scia[i - 1][1]); c.lineTo(scia[i][0], scia[i][1]); c.stroke();
      }
      c.save(); c.translate(x, y);
      const croce = () => { c.beginPath(); c.arc(0, 0, 15, 0, 2 * Math.PI); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { c.moveTo(dx * 13, dy * 13); c.lineTo(dx * 23, dy * 23); } };
      if (!olo) { croce(); c.strokeStyle = scuro(0.55 * a); c.lineWidth = 4; c.stroke(); }
      croce(); c.strokeStyle = `rgba(${ciano}, ${a.toFixed(3)})`; c.lineWidth = 1.8; c.stroke();
      c.fillStyle = `rgba(${ghiaccio}, ${a.toFixed(3)})`; c.beginPath(); c.arc(0, 0, 2.5, 0, 2 * Math.PI); c.fill();
      if (etichetta) {
        c.font = '500 10px Menlo, Monaco, monospace'; if ('letterSpacing' in c) c.letterSpacing = '1.5px';
        if (!olo) { c.fillStyle = scuro(0.6 * a); c.fillRect(20, 15, c.measureText(etichetta).width + 10, 16); }
        c.fillStyle = `rgba(${ghiaccio}, ${(0.92 * a).toFixed(3)})`; c.fillText(etichetta, 25, 27);
      }
      c.restore();
    }
  }

  return {
    apri, chiudi, azione, pagina, fx, passo, colori,
    get aperta() { return aperta; },
    porto() { return (G || geometria()).porto; },
    info() {
      const at = anchor();
      return { fase, aperta, visibile, R, rMax, entrataMs, nucleo: { x: at.x, y: at.y, R: at.R ?? at.r * 1.5 }, imgW, imgH, fotogrammi: fotogrammi.length, ultimoFot: ultimoFot > 0 ? Math.round(performance.now() - ultimoFot) : null,
        conn, assente: !!assenteDa, luce: +lucePagina.toFixed(3), olo, verbo: verboEl.textContent, det: detEl.textContent, mirino: { x: mx.x, y: my.x, a: ma.x },
        costo: costo.length ? { media: +(costo.reduce((a, b) => a + b, 0) / costo.length).toFixed(2), max: +costoMax.toFixed(2) } : null,
        onde: onde.length, ganci: ganci.length, scan: !!scan, img: G?.img, filo: filo.init };
    },
  };
}
