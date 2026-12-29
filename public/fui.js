// O.S.C.A.R. — i pannelli dell'HUD (richiesta di Tony del 30/11: un HUD FUI fitto di dettagli, ma utili). Ogni cifra e ogni
// linea che si muove viene da una misura o da un conto: il microfono e la voce veri (oscilloscopio, livello, spettro a
// cascata), i tempi del turno del cervello, i fotogrammi, il server, la batteria, l'agenda. Niente codici inventati.
//   - in alto il nastro del tempo, come la scala della prua di un caccia, coi promemoria sopra;
//   - a sinistra l'ingresso: riconoscitore, onda e livello del microfono, spettro degli ultimi secondi, la finestra per
//     parlare senza nome, quante frasi ha sentito e cosa ne ha fatto;
//   - a destra il cervello: stato e secondi del turno, modello ed effort, contesto, i passi del turno, la prima parola,
//     la voce e la frase che sta dicendo, con la sua onda;
//   - in basso a sinistra il sistema (fotogrammi con la soglia dei 45 di Tony, server, Google, batteria, memoria), a destra
//     il registro degli eventi, che scrive oscar.js.
// passo() gira a ogni fotogramma disegnato e tocca solo tele e trasformazioni; lento() 4 volte al secondo scrive i testi.
// Il testo entra solo con textContent.

const $ = (id) => document.getElementById(id);
const scrivi = (el, t) => { if (el.textContent !== t) el.textContent = t; };
const classe = (el, c, on) => { if (el.classList.contains(c) !== on) el.classList.toggle(c, on); };
const virgola = (x, d = 1) => x.toFixed(d).replace('.', ',');
const due = (n) => String(n).padStart(2, '0');
const migliaia = (n) => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const GIORNI = ['DOM', 'LUN', 'MAR', 'MER', 'GIO', 'VEN', 'SAB'];
const MESI = ['GEN', 'FEB', 'MAR', 'APR', 'MAG', 'GIU', 'LUG', 'AGO', 'SET', 'OTT', 'NOV', 'DIC'];
const C = { ciano: '#3ee6ff', vivo: '#b6f8ff', tenue: 'rgba(62, 230, 255, .32)', velo: 'rgba(62, 230, 255, .1)', testo2: 'rgba(150, 222, 238, .7)', blu: '#3d8bff', acqua: '#3dffd0' };

// La settimana ISO (lunedì il primo giorno, la prima settimana è quella col primo giovedì)
function settimana(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const g = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - g);
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
}

// Colori della cascata: dal nero al blu elettrico, al ciano, al bianco. 256 valori per byte dello spettro
const LUT = new Uint8ClampedArray(256 * 4);
{
  const tappe = [[0, [0, 0, 0]], [0.28, [6, 26, 70]], [0.5, [42, 110, 255]], [0.75, [62, 230, 255]], [1, [235, 253, 255]]];
  for (let v = 0; v < 256; v++) {
    const x = Math.min(1, Math.max(0, (v - 70) / 150)); // come l'anello dello spettro: sotto 70 è rumore di fondo
    let i = 1; while (i < tappe.length - 1 && tappe[i][0] < x) i++;
    const [a, ca] = tappe[i - 1], [b, cb] = tappe[i], f = (x - a) / (b - a || 1);
    for (let k = 0; k < 3; k++) LUT[v * 4 + k] = ca[k] + (cb[k] - ca[k]) * f;
    LUT[v * 4 + 3] = 255;
  }
}
// 64 bande a passo logaritmico, le stesse dell'anello dello spettro (oscar.js): da circa 94 Hz a 8 kHz con fftSize 1024
const BANDE_I = Array.from({ length: 65 }, (_, k) => Math.round(2 * (170 / 2) ** (k / 64)));
const RIGHE = 150; // righe della cascata: una per fotogramma, circa 2,5 s a 60 fps

export function createFui() {
  const tele = {
    onda: $('i-onda'), uscita: $('c-onda'), cascata: $('i-cascata'), lat: $('c-lat-g'), fps: $('s-fps-g'), nastro: $('n-tela'),
  };
  const g = Object.fromEntries(Object.entries(tele).map(([k, c]) => [k, c.getContext('2d')]));
  const el = Object.fromEntries(['i-cascata-b', 'n-ora', 'n-sessione', 'n-data', 'n-prossimo', 'i-stato', 'i-ear', 'i-db', 'i-cascata-t', 'i-fin', 'i-fin-b', 'i-conti',
    'i-rms', 'i-picco', 'c-modello', 'c-stato', 'c-t', 'c-contesto', 'c-passi', 'c-lat', 'c-voce', 'c-frase', 'c-frase-b',
    's-fps', 's-ms', 's-server', 's-browser', 's-batt', 's-heap', 'r-n'].map((id) => [id, $(id)]));
  tele.cascata.width = 64; tele.cascata.height = RIGHE;
  const riga = g.cascata.createImageData(64, 1);

  let dpr = 1, spento = false, nastroFatto = -1, latFatto = '', fpsFatto = -1;
  function dimensiona() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    for (const k of ['onda', 'uscita', 'lat', 'fps', 'nastro']) {
      const c = tele[k], w = Math.max(1, Math.round(c.offsetWidth * dpr)), h = Math.max(1, Math.round(c.offsetHeight * dpr));
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    }
    nastroFatto = -1; latFatto = ''; fpsFatto = -1;
  }
  addEventListener('resize', dimensiona);
  dimensiona();

  // ---------- L'oscilloscopio: 512 campioni (10,7 ms a 48 kHz), agganciati al primo passaggio per lo zero in salita, come il
  // trigger di un oscilloscopio vero: l'onda sta ferma e si vede la sua forma. Guadagno ×6, come il livello del nucleo ----------
  const campioni = new Float32Array(1024);
  function onda(c, an, colore, guadagno = 6) {
    const w = c.canvas.width, h = c.canvas.height;
    c.clearRect(0, 0, w, h);
    if (!an) return 0;
    an.getFloatTimeDomainData(campioni);
    let s = 0;
    for (let i = 0; i < 1024; i++) s += campioni[i] * campioni[i];
    let t = 0;
    for (let i = 1; i < 512; i++) if (campioni[i - 1] < 0 && campioni[i] >= 0 && campioni[i + 4] > campioni[i]) { t = i; break; }
    c.beginPath();
    const n = 512, dx = w / (n - 1), my = h / 2;
    for (let i = 0; i < n; i++) {
      const y = my - Math.max(-1, Math.min(1, campioni[t + i] * guadagno)) * (my - dpr);
      if (i) c.lineTo(i * dx, y); else c.moveTo(0, y);
    }
    c.lineWidth = 1.2 * dpr; c.strokeStyle = colore;
    c.stroke();
    return Math.sqrt(s / 1024);
  }

  // ---------- La cascata: una riga per fotogramma con le 64 bande del microfono, la più nuova in cima ----------
  const bins = new Uint8Array(512);
  let piccoHz = 0;
  function cascata(an, sr) {
    const c = g.cascata;
    c.drawImage(tele.cascata, 0, 0, 64, RIGHE - 1, 0, 1, 64, RIGHE - 1);
    if (an) an.getByteFrequencyData(bins); else bins.fill(0);
    let mx = 0, mi = 0;
    for (let k = 0; k < 64; k++) {
      let m = 0;
      for (let i = BANDE_I[k]; i < Math.max(BANDE_I[k] + 1, BANDE_I[k + 1]); i++) m = Math.max(m, bins[i]);
      riga.data.set(LUT.subarray(m * 4, m * 4 + 4), k * 4);
    }
    for (let i = 2; i < 171; i++) if (bins[i] > mx) { mx = bins[i]; mi = i; }
    piccoHz = mx > 120 ? (mi * sr) / 1024 : 0;
    c.putImageData(riga, 0, 0);
  }

  // ---------- Il misuratore del microfono: dBFS da −60 a 0, col picco che resta 1,5 s e poi scende di 20 dB al secondo ----------
  let db = -60, picco = -60, piccoFino = 0, rmsScritto = '', piccoScritto = '';
  function metro(rms, now, dt) {
    db = rms > 0 ? Math.max(-60, 20 * Math.log10(rms)) : -60;
    if (db >= picco) { picco = db; piccoFino = now + 1500; } else if (now > piccoFino) picco = Math.max(db, picco - 20 * dt);
    const v = ((db + 60) / 60 * 100).toFixed(1), p = ((picco + 60) / 60 * 100).toFixed(1);
    if (v !== rmsScritto) { rmsScritto = v; el['i-rms'].style.clipPath = `inset(0 ${(100 - v).toFixed(1)}% 0 0)`; }
    if (p !== piccoScritto) { piccoScritto = p; el['i-picco'].style.left = `calc(${p}% - 1px)`; }
  }

  // ---------- Il nastro del tempo: ±90 minuti, tacche ogni 5, ore e mezz'ore scritte, il passato più tenue ----------
  function nastro(ora, prossimi) {
    const c = g.nastro, w = c.canvas.width, h = c.canvas.height, MIN = 90, pxm = w / (2 * MIN);
    c.clearRect(0, 0, w, h);
    const base = h - 1.5 * dpr, m0 = ora.getHours() * 60 + ora.getMinutes() + ora.getSeconds() / 60;
    c.font = `${8 * dpr}px Menlo, monospace`; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    c.fillStyle = C.tenue; c.fillRect(0, base, w, dpr);
    // dove cadono i promemoria: lì la scritta della mezz'ora lascia il posto alla loro ora
    const xp = prossimi.map((p) => ((p.quando - ora.getTime()) / 60000) * pxm + w / 2);
    for (let m = Math.ceil((m0 - MIN) / 5) * 5; m <= m0 + MIN; m += 5) {
      const x = (m - m0) * pxm + w / 2, ore = m % 60 === 0, mezza = m % 30 === 0, passato = m < m0;
      const L = (ore ? 12 : mezza ? 8 : 4) * dpr;
      c.fillStyle = passato ? 'rgba(62, 230, 255, .28)' : ore ? C.vivo : C.ciano;
      c.globalAlpha = passato ? 1 : ore ? 0.95 : 0.6;
      c.fillRect(Math.round(x), base - L, Math.max(1, dpr), L);
      if (mezza && Math.abs(x - w / 2) > 46 * dpr && xp.every((q) => Math.abs(q - x) > 34 * dpr)) {
        const mm = ((m % 1440) + 1440) % 1440;
        c.fillStyle = passato ? C.testo2 : ore ? '#fff' : C.vivo;
        c.globalAlpha = passato ? 0.5 : ore ? 0.9 : 0.6;
        c.fillText(`${due(Math.floor(mm / 60))}:${due(mm % 60)}`, x, base - 15 * dpr);
      }
    }
    c.globalAlpha = 1;
    // i promemoria: un triangolo sul nastro, all'ora in cui arrivano
    for (const p of prossimi) {
      const d = new Date(p.quando), m = (p.quando - ora.getTime()) / 60000, x = m * pxm + w / 2;
      if (m < 0 || m > MIN) continue;
      c.fillStyle = '#fff'; c.shadowColor = C.ciano; c.shadowBlur = 6 * dpr;
      c.beginPath(); c.moveTo(x, base - 2 * dpr); c.lineTo(x - 4 * dpr, base - 9 * dpr); c.lineTo(x + 4 * dpr, base - 9 * dpr); c.closePath(); c.fill();
      c.shadowBlur = 0;
      c.fillStyle = C.vivo; c.fillText(`${due(d.getHours())}:${due(d.getMinutes())}`, x, base - 22 * dpr);
    }
    // adesso: il segno sotto il riquadro dell'ora
    c.fillStyle = '#fff'; c.fillRect(w / 2 - dpr / 2, base - 18 * dpr, dpr, 18 * dpr);
  }

  // ---------- Le serie: la prima parola delle ultime risposte, i fotogrammi degli ultimi 60 secondi ----------
  function serie(c, valori, { max, soglia, colore, punti = false }) {
    const w = c.canvas.width, h = c.canvas.height, n = valori.length;
    c.clearRect(0, 0, w, h);
    c.fillStyle = C.velo; c.fillRect(0, h - dpr, w, dpr);
    if (soglia != null) { // la soglia, tratteggiata, col suo numero
      const y = Math.round(h - (soglia / max) * (h - 4 * dpr) - dpr);
      c.fillStyle = 'rgba(255, 155, 51, .55)';
      for (let x = 0; x < w - 18 * dpr; x += 6 * dpr) c.fillRect(x, y, 3 * dpr, dpr);
      c.font = `${7.5 * dpr}px Menlo, monospace`; c.textAlign = 'right'; c.textBaseline = 'middle'; c.fillText(String(soglia), w, y);
    }
    if (!n) return;
    const dx = (w - 22 * dpr) / Math.max(1, (punti ? n : n - 1));
    c.beginPath();
    valori.forEach((v, i) => { const x = i * dx + (punti ? dx / 2 : 0), y = h - Math.min(1, v / max) * (h - 4 * dpr) - dpr; if (i) c.lineTo(x, y); else c.moveTo(x, y); });
    c.lineWidth = 1.2 * dpr; c.strokeStyle = colore; c.stroke();
    if (punti) valori.forEach((v, i) => { const x = i * dx + dx / 2, y = h - Math.min(1, v / max) * (h - 4 * dpr) - dpr; c.fillStyle = i === n - 1 ? '#fff' : colore; c.fillRect(x - 1.5 * dpr, y - 1.5 * dpr, 3 * dpr, 3 * dpr); });
  }

  // il fotogramma: intervalli fra un passo e l'altro, nell'ultimo secondo
  const intervalli = new Float32Array(120);
  let ni = 0, prima = 0;
  let dtUltimo = 0;
  return {
    // ogni fotogramma disegnato: mic e out sono gli analizzatori (out solo mentre la voce suona)
    passo(now, { mic, out, sr = 48000 }) {
      if (prima) { intervalli[ni++ % 120] = now - prima; }
      dtUltimo = prima ? (now - prima) / 1000 : 0; prima = now;
      if (spento) return;
      const rms = onda(g.onda, mic, C.ciano);
      onda(g.uscita, out, C.blu, 1.5); // la voce sintetizzata arriva fino a 0,5–0,9: a ×6 sarebbe tutta tagliata
      cascata(mic, sr);
      metro(rms, now, Math.min(0.1, dtUltimo));
    },

    // 4 volte al secondo, con lo stato raccolto da oscar.js
    lento(st) {
      const b = document.body.classList;
      spento = b.contains('olo') || b.contains('report') || b.contains('meteo') || b.contains('browsing');
      if (spento) return;
      const d = new Date(), ora = performance.now();
      // in alto
      scrivi(el['n-ora'], `${due(d.getHours())}:${due(d.getMinutes())}:${due(d.getSeconds())}`);
      const su = Math.floor(ora / 1000);
      scrivi(el['n-sessione'], `SESSIONE ${due(Math.floor(su / 3600))}:${due(Math.floor(su / 60) % 60)}:${due(su % 60)}`);
      scrivi(el['n-data'], `${GIORNI[d.getDay()]} ${due(d.getDate())} ${MESI[d.getMonth()]} ${d.getFullYear()}`);
      const prossimi = Array.isArray(st.server?.prossimi) ? st.server.prossimi.filter((p) => Number.isFinite(p?.quando)) : [];
      const pr = prossimi[0], pd = pr && new Date(pr.quando);
      scrivi(el['n-prossimo'], `SETT ${settimana(d)} · ${pr ? `PROSSIMO ${due(pd.getHours())}:${due(pd.getMinutes())} ${String(pr.cosa || '').toUpperCase()}` : 'AGENDA LIBERA PER 12 ORE'}`);
      const minuto = Math.floor(d.getTime() / 15000); // il nastro si sposta di un pixel ogni 20 s circa: ridisegnarlo ogni 15 basta
      const chiaveN = `${minuto} ${prossimi.map((p) => p.quando).join(',')}`;
      if (chiaveN !== nastroFatto) { nastroFatto = chiaveN; nastro(d, prossimi); }

      // l'ingresso
      const t = st.traccia;
      scrivi(el['i-stato'], t ? `AEC ${t.aec ? 'ON' : 'OFF'} · AGC ${t.agc ? 'ON' : 'OFF'} · ${Math.round((t.sr || 48000) / 1000)} KHZ` : 'NESSUNA TRACCIA');
      scrivi(el['i-ear'], st.ear.testo); classe(el['i-ear'], 'att', !st.ear.ok);
      scrivi(el['i-db'], db > -60 ? `${virgola(db)} DBFS · PICCO ${virgola(picco)}` : '−60 DBFS · SILENZIO');
      const sr = t?.sr || 48000, hz = (i) => (i * sr) / 1024; // le bande vanno dal bin 2 al 170 (fftSize 1024)
      scrivi(el['i-cascata-b'], `SPETTRO ${Math.round(hz(2))} HZ–${virgola(hz(170) / 1000)} KHZ`);
      scrivi(el['i-cascata-t'], piccoHz ? `PICCO ${Math.round(piccoHz)} HZ` : '—');
      const f = st.finestra;
      scrivi(el['i-fin'], f > 0 ? `APERTA · ${virgola(f * 15)} S` : 'CHIUSA · SERVE IL NOME'); classe(el['i-fin'], 'per', f > 0);
      el['i-fin-b'].style.transform = `scaleX(${Math.max(0, f).toFixed(3)})`;
      const k = st.conti;
      scrivi(el['i-conti'], `${k.domande} PER LUI · ${k.altre} NO · ${k.eco} ECO · ${k.stop} STOP`);

      // il cervello
      const cv = st.server?.cervello;
      const modello = cv?.modello ? String(cv.modello).replace(/^claude-/, '').replace(/-(\d+)-(\d+)$/, ' $1.$2').toUpperCase() : '—';
      scrivi(el['c-modello'], cv ? `${modello} · EFFORT ${String(cv.effort || '—').toUpperCase()}` : '—');
      // il turno in corso, o l'ultimo: i secondi da quando è partita la domanda a quando il cervello ha finito
      const tu = st.turno;
      scrivi(el['c-t'], tu ? `${virgola(((tu.fine || ora) - tu.da) / 1000)} S` : '—');
      scrivi(el['c-stato'], tu ? `TURNO ${tu.n} · ${tu.fine ? 'CHIUSO' : 'IN CORSO'}` : 'NESSUN TURNO');
      scrivi(el['c-contesto'], cv?.contesto ? `${migliaia(cv.contesto)} TOKEN` : '—');
      const passi = st.turno?.passi || [], chiaveP = `${st.turno?.da} ${passi.length}`;
      if (el['c-passi'].dataset.k !== chiaveP) {
        el['c-passi'].dataset.k = chiaveP;
        el['c-passi'].replaceChildren(...passi.slice(-9).map((p) => {
          const li = document.createElement('li'), em = document.createElement('em'), sp = document.createElement('span');
          em.textContent = `+${virgola((p.t - st.turno.da) / 1000)}`; sp.textContent = p.testo; li.append(em, sp); return li;
        }));
      }
      const lat = st.latenze, ultima = lat[lat.length - 1];
      const ord = [...lat].sort((a, b) => a - b), med = ord.length ? ord[Math.floor((ord.length - 1) / 2)] : null;
      scrivi(el['c-lat'], ultima == null ? '—' : `${virgola(ultima)} S · MEDIANA ${virgola(med)} (${lat.length})`);
      const chiaveL = lat.join(',');
      if (chiaveL !== latFatto) { latFatto = chiaveL; serie(g.lat, lat, { max: Math.max(4, ...lat) * 1.1, colore: C.ciano, punti: true }); }
      const v = st.server?.voice;
      scrivi(el['c-voce'], !v ? '—' : v.provider === 'eleven' ? `ELEVENLABS · ${String(v.voce || '').replace(/^eleven_/, '').replace(/_/g, ' ').replace(/ v(\d) (\d)$/, ' V$1.$2').toUpperCase()}`
        : `MAC · ${String(v.voce || 'SISTEMA').toUpperCase().slice(0, 18)}${v.motivo ? ' · ELEVENLABS SPENTO' : ''}`);
      classe(el['c-voce'], 'att', Boolean(v?.motivo));
      const fr = st.frase;
      scrivi(el['c-frase'], fr ? `${fr.n ? `N. ${fr.n} · ` : ''}${virgola(fr.trascorso)}/${virgola(fr.durata)} S${fr.coda ? ` · CODA ${fr.coda}` : ''}` : st.coda ? `CODA ${st.coda}` : '—');
      el['c-frase-b'].style.transform = `scaleX(${fr ? Math.min(1, fr.trascorso / Math.max(0.01, fr.durata)).toFixed(3) : 0})`;

      // il sistema
      const sec = st.secondi, ul = sec[sec.length - 1];
      scrivi(el['s-fps'], ul ? `${ul.n} FPS` : '—');
      if (ul && ul.s !== fpsFatto) { fpsFatto = ul.s; serie(g.fps, sec.slice(-60).map((x) => x.n), { max: Math.max(64, ...sec.slice(-60).map((x) => x.n)), soglia: 45, colore: C.ciano }); }
      let somma = 0, mx = 0; const n = Math.min(ni, 120);
      for (let i = 0; i < n; i++) { somma += intervalli[i]; mx = Math.max(mx, intervalli[i]); }
      scrivi(el['s-ms'], n ? `${virgola(somma / n)} MS · MAX ${virgola(mx)}` : '—');
      scrivi(el['s-server'], st.rtt == null ? 'PERSO' : `${Math.round(st.rtt)} MS`); classe(el['s-server'], 'att', st.rtt == null);
      scrivi(el['s-browser'], st.server ? (st.server.browser ? 'PRONTO' : 'NON PRONTO') : '—');
      const bt = st.batteria;
      const bassa = bt && !bt.charging && bt.level < 0.2;
      scrivi(el['s-batt'], !bt ? '—' : `${Math.round(bt.level * 100)} % · ${bt.charging ? 'IN CARICA' : bassa ? 'CHROME A 30 FPS' : 'A BATTERIA'}`); classe(el['s-batt'], 'att', Boolean(bassa));
      scrivi(el['s-heap'], performance.memory ? `${Math.round(performance.memory.usedJSHeapSize / 1048576)} MB` : '—');
      scrivi(el['r-n'], `${st.eventi} EVENTI`);
    },
  };
}
