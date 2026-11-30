// hud-foto.mjs — l'HUD vero (public/index.html e oscar.js) in un Chrome headless sulla GPU del Mac, con un server finto:
// cervello a copione, voce finta (un tono a sillabe), stato fisso. Fa una sequenza di foto dei momenti che contano.
//   node prove/hud-foto.mjs [--uscita <cartella>] [--porta 4481] [--cdp 9581] [--solo casa,report]
// Niente microfono né fotocamera veri (dispositivi finti), niente rete: solo questo server. Il riconoscimento vocale è finto
// (disponibile ma muto), così l'HUD è «in ascolto» senza scaricare il modello italiano; le frasi arrivano da oscarSente/oscarParziale.
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import * as THREE from 'three';
import { createOlogramma } from '../ologramma.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : d; };
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const USCITA = path.resolve(arg('uscita', fs.mkdtempSync(path.join(os.tmpdir(), 'hud-foto-'))));
const PORTA = Number(arg('porta', 4481)), CDP = Number(arg('cdp', 9581));
const SOLO = arg('solo', '') ? new Set(arg('solo', '').split(',')) : null;
const W = 1470, H = 956, ORIGINE = `http://localhost:${PORTA}`;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
fs.mkdirSync(USCITA, { recursive: true });
const LAVORO = fs.mkdtempSync(path.join(os.tmpdir(), 'hud-foto-chrome-'));
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
async function attendi(fn, ms, passo = 100) { const fine = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > fine) return v; await pausa(passo); } }

// ---------------------------------------------------------------- voce finta: 1,8 s di tono a sillabe, WAV 16 bit
function wav(secondi = 1.8, hz = 22050) {
  const n = Math.round(secondi * hz), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22); b.writeUInt32LE(hz, 24); b.writeUInt32LE(hz * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) { const t = i / hz, sill = Math.abs(Math.sin(Math.PI * 4.2 * t)) ** 0.6, v = Math.sin(2 * Math.PI * 180 * t) * 0.5 + Math.sin(2 * Math.PI * 360 * t) * 0.2;
    b.writeInt16LE(Math.round(v * sill * 0.8 * 32767), 44 + i * 2); }
  return b;
}
const VOCE = wav();
function png(w, h) { // una foto finta per le schede: un gradiente blu notte, PNG vero
  const blocco = (tipo, dati) => { const l = Buffer.alloc(4), c = Buffer.alloc(4), t = Buffer.from(tipo); l.writeUInt32BE(dati.length); c.writeUInt32BE(zlib.crc32(Buffer.concat([t, dati])) >>> 0); return Buffer.concat([l, t, dati, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const righe = Buffer.alloc((3 * w + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (3 * w + 1) + 1 + 3 * x; righe[o] = 10 + (40 * x) / w; righe[o + 1] = 40 + (90 * y) / h; righe[o + 2] = 70 + (110 * (x + y)) / (w + h); }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), blocco('IHDR', ihdr), blocco('IDAT', zlib.deflateSync(righe)), blocco('IEND', Buffer.alloc(0))]);
}
const FOTO = png(640, 360);
// La pagina di prova del browser, come la tavola del design: carta bianca, inchiostro scuro, un modulo
const PAGINA_PROVA = `<!doctype html><body style="margin:0;font:16px 'Helvetica Neue',Arial;color:#1b1a17;background:#fff">
<div style="display:flex;justify-content:space-between;align-items:center;height:76px;padding:0 56px;border-bottom:1px solid #dcd7ce"><b style="font:22px Georgia">Osteria del Porto</b><span style="color:#69645b">Menù · Chi siamo · Dove siamo</span></div>
<div style="display:grid;grid-template-columns:1fr 480px;gap:64px;padding:48px 56px 0"><div><div style="font-size:12px;letter-spacing:.18em;color:#69645b">CUCINA DI PESCE · GENOVA</div>
<div style="margin:14px 0 16px;font:54px/1.05 Georgia">Osteria del Porto</div><div style="color:#69645b">Via del Molo 4 · aperto da martedì a domenica</div>
<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:20px;margin-top:44px"><div style="height:196px;border-radius:10px;background:#d3cdc2"></div><div style="height:196px;border-radius:10px;background:#d3cdc2"></div><div style="height:196px;border-radius:10px;background:#d3cdc2"></div></div></div>
<div style="padding:28px;border:1px solid #dcd7ce;border-radius:14px;background:#f6f4f0"><div style="font:26px Georgia">Prenota un tavolo</div>
<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:24px"><input value="2" style="box-sizing:border-box;width:100%;height:46px;font-size:16px;padding:0 14px;border:1px solid #dcd7ce;border-radius:8px"><input id="data" placeholder="Data" style="box-sizing:border-box;width:100%;height:46px;font-size:16px;padding:0 14px;border:1px solid #dcd7ce;border-radius:8px"><input placeholder="Ora" style="box-sizing:border-box;width:100%;height:46px;font-size:16px;padding:0 14px;border:1px solid #dcd7ce;border-radius:8px"></div>
<input placeholder="Nome e cognome" style="width:100%;box-sizing:border-box;margin-top:18px;height:46px;font-size:16px;padding:0 14px;border:1px solid #dcd7ce;border-radius:8px">
<button id="conferma" style="width:100%;height:52px;margin-top:24px;border:0;border-radius:999px;background:#1b1a17;color:#fff;font-size:16px">Conferma la prenotazione</button></div></div></body>`;
// Le schede (27/11): una risposta con tre frasi e due schede, ognuna subito dopo la frase che la nomina, e la foto della prima
const MUSEI = [[300, { t: 'say', s: 'Guardo subito.' }], [400, { t: 'say', s: 'Il Louvre domina con circa nove milioni di visitatori nel duemilaventicinque.' }],
  [5, { t: 'vedi', id: 'a1', nome: 'Louvre', tipo: "museo d'arte", numeri: ['9,05 mln visitatori (2025)'], fonte: 'theartnewspaper.com' }],
  [5, { t: 'say', s: "Al secondo posto c'è il Museo d'Orsay, con circa tre milioni e ottocentomila." }],
  [5, { t: 'vedi', id: 'a2', nome: "Museo d'Orsay", tipo: "museo d'arte", numeri: ['3,8 mln visitatori (2025)', 'aperto dal 1986'], fonte: 'theartnewspaper.com' }],
  [200, { t: 'vedi-foto', id: 'a1', url: '/api/schede/foto/a1' }]];

// Le interruzioni (28/11): una risposta lunga a cui Tony parla sopra
const COLOSSEO = ["Il Colosseo fu inaugurato nell'ottanta dopo Cristo.", 'Poteva contenere circa cinquantamila spettatori.',
  'Aveva un sistema di tende per fare ombra.', "Sotto l'arena c'erano gallerie e montacarichi.", 'Nel Medioevo fu usato come cava di pietra.',
  'Oggi è il monumento più visitato di Roma.'];

// ---------------------------------------------------------------- un ologramma con la ricerca sui pezzi
// Lo stato è quello vero di ologramma.mjs (senza calcolo): l'HUD lo legge da GET /api/ologramma dopo l'evento «holo», come
// con il cervello. Dal 22/11 lo disegna Blender: qui si guarda solo che l'HUD gli lasci il posto.
const OLO = createOlogramma({ cartella: path.join(LAVORO, 'stato'), calcola: () => { throw new Error('questa prova non calcola'); } });
const PORTATILE = { titolo: 'Portatile di prova', descrizione: 'Cinque pezzi per provare la scheda con la ricerca.', vista: { selezionato: 'scocca' }, pezzi: [
  { id: 'scocca', nome: 'Scocca inferiore', forma: 'scatola', misure: { x: 304, y: 6, z: 215 }, materiale: 'alluminio-6061',
    materiale_vero: 'alluminio 6063 riciclato al 100%, anodizzato, blu mezzanotte', // 60
    fattura: 'fresata da un blocco estruso, poi sabbiata e anodizzata; le sedi delle viti sono filettate dopo e i bordi smussati da un utensile diamantato' }, // 140
  { id: 'schermo', nome: 'Schermo', forma: 'scatola', misure: { x: 304, y: 200, z: 4 }, posizione: [0, 103, -105], rotazione: [-12, 0, 0],
    materiale_vero: 'vetro alluminosilicato su pannello IPS', fattura: '<img src=x onerror=alert(1)> laminato al pannello, bordi incollati' }, // senza chiave del calcolo
  { id: 'batteria', nome: 'Batteria', forma: 'scatola', misure: { x: 220, y: 4, z: 90 }, posizione: [0, 5, 40], interno: true, materiale_vero: 'polimeri di litio, 52,6 Wh', fattura: 'quattro celle a sacchetto incollate' },
  { id: 'scheda', nome: 'Scheda logica', forma: 'scatola', misure: { x: 180, y: 2, z: 40 }, posizione: [0, 5, -60], interno: true, materiale: 'generico' },
  { id: 'cerniera', nome: 'Cerniera', forma: 'cilindro', misure: { r: 4, h: 250 }, posizione: [0, 7, -108], rotazione: [0, 0, 90], materiale: 'acciaio-s235' },
] };
// ---------------------------------------------------------------- server finto
let guasto = false; // true: /api/status risponde 500 (server che non c'è più)
const TIPI = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.wasm': 'application/wasm', '.task': 'application/octet-stream', '.css': 'text/css' };
const PUB = path.join(REPO, 'public'), THREE_DIR = path.join(REPO, 'node_modules', 'three'), MP = path.join(REPO, 'node_modules', '@mediapipe', 'tasks-vision');
const sotto = (base, rel) => { const f = path.resolve(base, '.' + path.sep + decodeURIComponent(rel)); return f === base || f.startsWith(base + path.sep) ? f : null; };
let ultimoPerche, ultimoCorpo = {}; // il perché dell'ultima domanda (il server vero ne fa la riga [sentito] per il cervello) e la domanda intera
const corpo = (req) => new Promise((ok) => { let s = ''; req.on('data', (d) => { s += d; }); req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch { ok({}); } }); });
async function copione(res, testo) { // il cervello finto: eventi NDJSON con le loro pause
  res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
  // L'eco (27/11): sei frasi, la prima cita «aspetta» e «basta», come quando O.S.C.A.R. spiega perché si era fermato
  const FERMATO = ['Mi sono fermato perché mi hai detto aspetta, mi basta così.', 'Il riconoscitore aveva scritto non mi basta, e io sono andato avanti.',
    'Adesso ti racconto il resto con calma, una cosa alla volta.', 'Prima di tutto il riconoscitore sente anche la mia voce.',
    'Poi capita che scriva una parola simile a quella giusta.', 'Per esempio sente pasta e scrive un\'altra cosa.'];
  const passi = /fermato/i.test(testo) ? FERMATO.map((f, i) => [i ? 5 : 300, { t: 'say', s: f }])
    : /colosseo/i.test(testo) ? COLOSSEO.map((f, i) => [i ? 5 : 300, { t: 'say', s: f }])
    : /pubblicit/i.test(testo) ? [[300, { t: 'ignore' }]] // un'interruzione che era la TV
    : /musei/i.test(testo) ? MUSEI.map(([ms, e]) => [ms, e.id ? { ...e, id: `${e.id}-${testo.length}` } : e.url ? { ...e, id: `a1-${testo.length}`, url: `${e.url}-${testo.length}` } : e])
    : /scheda/i.test(testo) // una ricerca senza browser (eventi «web»), poi l'ologramma: «schermo» sceglie il pezzo senza chiave
    ? [[200, { t: 'web', name: 'ricerca', detail: '' }], [700, { t: 'web', name: 'pagina', detail: 'ifixit.com' }],
      [1300, () => ({ t: 'holo', v: OLO.esegui(/schermo/.test(testo) ? { azione: 'modifica', vista: { selezionato: 'schermo' } } : /niente/.test(testo) ? { azione: 'modifica', vista: { selezionato: 'scheda' } } : { azione: 'mostra', modello: PORTATILE }).versione })],
      [300, { t: 'say', s: 'Ecco il portatile.' }]]
    : /browser/i.test(testo)
    ? [[200, { t: 'tool', name: 'navigate', detail: 'esempio.it' }], [300, { t: 'show' }], [900, { t: 'tool', name: 'snapshot' }],
      [1100, () => { nuovoFotogramma(); return { t: 'tool', name: 'click', detail: 'Data' }; }],
      [5, { t: 'fx', tipo: 'muovi', ...BERSAGLI.data }], [5, { t: 'fx', tipo: 'clic', ...BERSAGLI.data }],
      [700, () => { nuovoFotogramma(); return { t: 'tool', name: 'type', detail: 'Data' }; }], [5, { t: 'fx', tipo: 'tasto' }], [80, { t: 'fx', tipo: 'tasto' }],
      [700, { t: 'tool', name: 'hover', detail: 'Conferma la prenotazione' }], [5, { t: 'fx', tipo: 'muovi', ...BERSAGLI.conferma }],
      [900, { t: 'say', s: 'Ecco, ho aperto la pagina.' }]]
    : [[400, { t: 'mac', name: 'agenda', detail: '' }], [1900, { t: 'say', s: 'Domani a Torino sole, massima quattordici gradi.' }], [150, { t: 'say', s: 'Porta comunque una giacca.' }]];
  for (const [ms, ev] of passi) { await pausa(ms); if (res.destroyed) return; res.write(JSON.stringify(typeof ev === 'function' ? ev() : ev) + '\n'); }
  res.end();
}
const PROMEMORIA = Date.now() + 40 * 60_000; // un promemoria fra 40 minuti, per il nastro del tempo
let PAGINA = null, BERSAGLI = {}, schermo = true; // lo screencast finto: la pagina di prova fotografata all'inizio, in MJPEG come il server vero
const flussi = new Set();
const manda = (r) => { if (!PAGINA) return; r.write(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${PAGINA.length}\r\n\r\n`); r.write(PAGINA); r.write('\r\n'); };
const nuovoFotogramma = () => { for (const r of flussi) manda(r); };
const server = http.createServer(async (req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p === '/api/screen') {
    if (!schermo) { res.writeHead(503); return res.end(); }
    res.writeHead(200, { 'content-type': 'multipart/x-mixed-replace; boundary=frame', 'cache-control': 'no-store' });
    flussi.add(res); res.on('close', () => flussi.delete(res)); manda(res); return;
  }
  if (p === '/__schermo') { schermo = new URL(req.url, 'http://x').searchParams.get('on') === '1'; if (!schermo) for (const r of flussi) r.destroy(); res.writeHead(204); return res.end(); }
  if (p === '/api/status') { if (guasto) { res.writeHead(500); return res.end(); } res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ voice: { provider: 'eleven', voce: 'eleven_flash_v2_5' }, browser: true, gifs: false, agenda: 0, ologramma: 0,
      cervello: { modello: 'claude-opus-5-5', effort: 'low', contesto: 48213 }, prossimi: [{ quando: PROMEMORIA, cosa: 'chiamare Giulia' }] })); }
  if (p === '/api/ask') { const b = await corpo(req); ultimoPerche = b.why; ultimoCorpo = b; return copione(res, b.text || ''); }
  if (p.startsWith('/api/schede/foto/')) { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(FOTO); }
  if (p === '/api/tts') { await corpo(req); res.writeHead(200, { 'content-type': 'audio/wav' }); return res.end(VOCE); }
  if (p === '/api/ologramma' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(OLO.stato())); }
  if (p === '/api/ologramma') { const r = OLO.esegui(await corpo(req), { daHud: true }); res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: r.ok, versione: r.versione })); } // Esc dall'HUD
  if (p.startsWith('/api/')) { await corpo(req); res.writeHead(204); return res.end(); }
  if (p === '/__guasto') { guasto = new URL(req.url, 'http://x').searchParams.get('on') === '1'; res.writeHead(204); return res.end(); }
  const f = p === '/' ? path.join(PUB, 'index.html') : p.startsWith('/three/') ? sotto(THREE_DIR, p.slice(7)) : p.startsWith('/mediapipe/') ? sotto(MP, p.slice(11)) : sotto(PUB, p.slice(1));
  if (!f || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TIPI[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((ok, ko) => { server.once('error', ko); server.listen(PORTA, '127.0.0.1', ok); });

// ---------------------------------------------------------------- Chrome e CDP
const profilo = path.join(LAVORO, 'chrome');
fs.mkdirSync(profilo, { recursive: true });
fs.writeFileSync(path.join(profilo, 'Local State'), JSON.stringify({ performance_tuning: { battery_saver_mode: { state: 0 } } }));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profilo}`, '--mute-audio', '--no-first-run',
  '--no-default-browser-check', `--window-size=${W},${H}`, '--force-device-scale-factor=2', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  'about:blank'], { stdio: 'ignore' });
const guardia = setTimeout(() => { console.error('dura più di 6 minuti: chiudo'); chrome.kill('SIGKILL'); process.exit(1); }, 360000);
let ws = null, nId = 0;
const attese = new Map(), eccezioni = [], errori = [], host = new Set();
async function connetti() {
  let pagina;
  for (let k = 0; k < 75 && !pagina; k++) { await pausa(200); try { pagina = (await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json()).find((t) => t.type === 'page'); } catch {} }
  if (!pagina) throw new Error(`Chrome non risponde sulla porta ${CDP}`);
  ws = new WebSocket(pagina.webSocketDebuggerUrl);
  await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = ko; });
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && attese.has(d.id)) { const a = attese.get(d.id); attese.delete(d.id); d.error ? a.ko(new Error(d.error.message)) : a.ok(d.result); return; }
    if (d.method === 'Network.requestWillBeSent') { const u = d.params.request.url; if (/^https?:/.test(u)) host.add(new URL(u).host); }
    else if (d.method === 'Runtime.exceptionThrown') eccezioni.push((d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).slice(0, 400));
    else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errori.push(d.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 400));
  };
}
const cdp = (method, params = {}) => new Promise((ok, ko) => { const i = ++nId; attese.set(i, { ok, ko }); ws.send(JSON.stringify({ id: i, method, params })); });
async function ev(espressione) {
  const r = await cdp('Runtime.evaluate', { expression: espressione, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
const fatte = [];
async function foto(nome) {
  if (SOLO && !SOLO.has(nome)) return;
  const r = await cdp('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 0.5 } });
  const f = path.join(USCITA, `${nome}.png`); fs.writeFileSync(f, Buffer.from(r.data, 'base64')); fatte.push(nome);
  console.log(`foto  ${nome}`);
}
async function vai(query, pronto = true) {
  await cdp('Page.navigate', { url: `${ORIGINE}/${query}` });
  if (pronto && !(await attendi(() => ev("document.body?.classList.contains('ready') === true").catch(() => false), 25000, 200))) throw new Error(`l'HUD non è pronto: ${query}`);
}
async function tasto(k, code, vk) { await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }); await pausa(100); }
let codice = 0;
const modo = () => ev('document.body.dataset.mode');
// Un controllo che può fallire: una riga PASS o FAIL, e con un FAIL la prova esce con 1
let controlli = 0, falliti = 0;
function controlla(ok, nome, dettagli = '') { controlli++; if (!ok) { falliti++; codice = 1; } console.log(`${ok ? 'PASS' : 'FAIL'}  ${nome}${dettagli ? '  —  ' + dettagli : ''}`); return ok; }
try {
  await connetti();
  for (const d of ['Page', 'Runtime', 'Network']) await cdp(`${d}.enable`);
  await cdp('Network.setCacheDisabled', { cacheDisabled: true });
  let dentro = await ev('[innerWidth, innerHeight]');
  if (dentro[0] !== W || dentro[1] !== H) {
    const { windowId } = await cdp('Browser.getWindowForTarget');
    await cdp('Browser.setWindowBounds', { windowId, bounds: { width: 2 * W - dentro[0], height: 2 * H - dentro[1] } });
    await pausa(300);
  }
  // La pagina che O.S.C.A.R. usa nella prova: un modulo di prenotazione, 1440 × 752 come la finestra di Google vera
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 752, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url: 'data:text/html;charset=utf-8,' + encodeURIComponent(PAGINA_PROVA) }); await pausa(700);
  BERSAGLI = await ev(`Object.fromEntries(['data', 'conferma'].map((id) => { const r = document.getElementById(id).getBoundingClientRect(), W = innerWidth, H = innerHeight;
    return [id, { x: (r.left + r.width / 2) / W, y: (r.top + r.height / 2) / H, bx: r.left / W, by: r.top / H, bw: r.width / W, bh: r.height / H, px: Math.round(r.left + r.width / 2), py: Math.round(r.top + r.height / 2) }]; }))`);
  PAGINA = Buffer.from((await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 70 })).data, 'base64');
  await cdp('Emulation.clearDeviceMetricsOverride'); await cdp('Page.navigate', { url: 'about:blank' }); await pausa(300);
  // Riconoscimento finto: disponibile, ma non sente niente da solo
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `class FintoSR { static available() { return Promise.resolve('available'); } static install() { return Promise.resolve(true); }
    start(t) { const i = t?.getSettings?.() || {}; window.__srTraccia = t ? t.kind + ' ' + (i.echoCancellation === true ? 'con AEC' : 'senza AEC') + (i.autoGainControl === false ? '' : ' e AGC') : 'nessuna'; } stop() {} abort() {} }
    Object.defineProperty(window, 'SpeechRecognition', { value: FintoSR }); Object.defineProperty(window, 'webkitSpeechRecognition', { value: FintoSR });
    try { localStorage.setItem('oscar-mani', '0') } catch {}` });

  // Avvio: la formazione ferma a 1, 3,5 e 6 secondi
  if (!SOLO || ['avvio-03', 'avvio-07', 'avvio-11'].some((n) => SOLO.has(n))) {
    // l'avvio del 27/11: goccia fatta a 0,85 s, pronto a 1,45 s
    for (const [t, nome] of [[0.3, 'avvio-03'], [0.7, 'avvio-07'], [1.1, 'avvio-11']]) { await vai(`?debug&t=${t}`, false); await pausa(2500); await foto(nome); }
  }
  await vai('?debug');
  await pausa(2500); await foto('casa');
  // Il 28/11 col microfono suo il riconoscitore trascriveva 25 parole su 27 della voce di O.S.C.A.R. dalle casse, sulla traccia con
  // la cancellazione dell'eco 0 (prova con casse e microfono veri del MacBook Air, nel CLAUDE.md)
  const traccia = await attendi(() => ev('window.__srTraccia'), 3000);
  controlla(traccia === 'audio con AEC', "il riconoscitore ascolta la traccia del microfono con la cancellazione dell'eco, senza controllo automatico del guadagno (che abbassa il cursore di macOS)", String(traccia));
  // Nome parlato, sigla puntata e trascrizioni vicine.
  const SI = ['Oscar', 'oscar,', 'O.S.C.A.R.', 'Oskar'], NO = ['cosa', 'tasca', 'scarto', 'osare', 'mosca'];
  const nomi = await ev(`${JSON.stringify([...SI, ...NO])}.map((w) => window.oscarNome(w))`);
  controlla(Array.isArray(nomi) && nomi.slice(0, SI.length).every(Boolean) && nomi.slice(SI.length).every((x) => !x),
    'Oscar e la sigla puntata svegliano; le altre parole di prova no', JSON.stringify([...SI, ...NO].map((w, i) => `${w} ${nomi?.[i] ? 'sì' : 'no'}`)));
  // Il filtro dal 12/11: senza nome passa solo una frase cominciata nei 15 s dopo che O.S.C.A.R. ha parlato. Qui O.S.C.A.R. non ha
  // ancora parlato, quindi comandi, saluti e verbi dell'ologramma da soli non arrivano al cervello.
  const senzaNome = [];
  for (const f of ['dimmi che ore sono', 'ciao', 'puoi aprire il browser', 'esplodilo', 'boh']) {
    const prima = ultimoPerche;
    await ev(`oscarSente(${JSON.stringify(f)}); true`); await pausa(1100);
    senzaNome.push(`${f}: ${await ev("document.getElementById('esito').textContent")}${ultimoPerche !== prima ? ' (CHIESTA)' : ''}`);
  }
  await foto('non-per-oscar');
  controlla(senzaNome.every((x) => x.endsWith('NON PER O.S.C.A.R.')), 'senza nome e fuori dalla finestra non passa niente: comandi, saluti, verbi dell\'ologramma', senzaNome.join(' | '));
  await ev("oscarParziale('oscar dimmi che tempo fa domani a'); true"); await pausa(700); await foto('ascolto-parziale');
  await ev("oscarParziale(''); oscarSente('oscar dimmi che tempo fa domani a Torino'); true"); await pausa(1000); await foto('ascolto-esito');
  const esitoNome = await attendi(() => ev("document.getElementById('esito').textContent").then((t) => t === 'PER O.S.C.A.R. · NOME' && t), 3000, 100);
  controlla(esitoNome === 'PER O.S.C.A.R. · NOME', 'chiamato «oscar», la scheda dell\'ascolto scrive PER O.S.C.A.R. · NOME', esitoNome || await ev("document.getElementById('esito').textContent"));
  await attendi(() => ultimoPerche === 'nome', 3000, 100);
  controlla(ultimoPerche === 'nome', 'la domanda arriva al server col suo perché (nome)', String(ultimoPerche));
  await pausa(900); await foto('pensiero');
  await attendi(async () => (await modo()) === 'speaking', 6000); await pausa(500); await foto('parla');
  // 1,5 s: una frase senza parole di almeno tre lettere entro 1,2 s dalla fine della voce è presa per eco (isEcho)
  await attendi(async () => (await modo()) === 'idle', 12000); await pausa(1500);
  // I pannelli (30/11): i numeri vengono dai dati veri. Subito dopo la risposta la finestra per parlare senza nome è aperta, e
  // l'arco del quadrante lo dice; il cervello ha i passi del turno coi tempi e la prima parola; l'ingresso conta le frasi sentite
  // (le 5 senza nome di prima e la domanda col nome)
  const pan = await ev(`(() => { const t = (id) => document.getElementById(id).textContent; return { fin: t('i-fin'), giro: document.getElementById('giro').className + ' | ' + t('giro'),
    passi: [...document.querySelectorAll('#c-passi li')].map((l) => l.textContent).join(' '), lat: t('c-lat'), conti: t('i-conti'), stato: t('status'), modello: t('c-modello'), contesto: t('c-contesto'), prossimo: t('n-prossimo') }; })()`);
  controlla(/^APERTA · \d+,\d S$/.test(pan.fin) && /\bon\b/.test(pan.giro) && /finestra/.test(pan.giro) && / \d+ S$/.test(pan.giro) && pan.stato === 'PARLA PURE, SENZA NOME',
    "dopo la risposta la finestra senza nome è aperta: il pannello conta i secondi, l'arco del quadrante li mostra e la scritta di stato lo dice", `${pan.fin} | ${pan.giro} | ${pan.stato}`);
  controlla(['DOMANDA · NOME', 'MAC · AGENDA', 'VOCE · PRIMA FRASE', 'FINE DEL CERVELLO'].every((p) => pan.passi.includes(p)) && /^\d+,\d S · MEDIANA \d+,\d \(1\)$/.test(pan.lat),
    'il pannello del cervello ha i passi del turno coi loro tempi, e la prima parola', `${pan.passi} | ${pan.lat}`);
  controlla(pan.conti === '1 PER LUI · 5 NO · 0 ECO · 0 STOP', "l'ingresso conta le frasi sentite e cosa ne ha fatto", pan.conti);
  const ore = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  controlla(pan.modello === 'OPUS 5.5 · EFFORT LOW' && pan.contesto === '48.213 TOKEN' && pan.prossimo.endsWith(`PROSSIMO ${ore(PROMEMORIA)} CHIAMARE GIULIA`),
    'modello, effort, contesto e il prossimo promemoria arrivano dallo stato del server', `${pan.modello} | ${pan.contesto} | ${pan.prossimo}`);
  // Il costo dei pannelli a fotogramma, durante la risposta (onde, cascata, misuratore). Criterio scritto prima: mediana sotto
  // 0,5 ms e 99° percentile sotto 2 ms di CPU (previsione: 0,1–0,3 ms di mediana)
  const cf = await ev("(() => { const q = (l, p) => { const v = l.slice().sort((a, b) => a - b); return +v[Math.floor(p * (v.length - 1))].toFixed(3); }; const c = window.__fuiCosto; return { n: c.passo.length, mediana: q(c.passo, 0.5), p99: q(c.passo, 0.99), lento: q(c.lento, 0.5), lentoMax: q(c.lento, 1) }; })()");
  controlla(cf.mediana < 0.5 && cf.p99 < 2, 'i pannelli costano poco a fotogramma', `passo: mediana ${cf.mediana} ms, p99 ${cf.p99} ms su ${cf.n} fotogrammi; testi (4 al secondo): mediana ${cf.lento} ms, massimo ${cf.lentoMax} ms`);
  ultimoPerche = undefined;
  await ev("oscarSente('sì'); true");
  await attendi(() => ultimoPerche === 'conversazione', 3000, 100);
  const esitoSi = await ev("document.getElementById('esito').textContent");
  controlla(ultimoPerche === 'conversazione' && esitoSi === 'PER O.S.C.A.R. · CONVERSAZIONE', 'subito dopo la risposta un «sì» da solo passa, come conversazione', `${esitoSi}; perché ${ultimoPerche}`);
  await attendi(async () => (await modo()) === 'speaking', 6000); await attendi(async () => (await modo()) === 'idle', 12000); await pausa(800);
  await ev("oscarAllarme('prova', 1, 'CALCOLO DEGLI SFORZI FALLITO'); true"); await pausa(1500); await foto('allarme-1');
  await ev("oscarAllarme('prova', 2, 'SERVER NON RAGGIUNGIBILE'); true"); await pausa(1500); await foto('allarme-2');
  await ev("oscarAllarme('prova', 0); true"); await pausa(600);
  // Le schede (27/11): compaiono all'inizio della loro frase più la quota del nome, la voce non aspetta, la precedente si riduce
  await ev("oscarAsk('dimmi i musei di Parigi'); true");
  await attendi(() => ev("window.__tempi.schede.length >= 2"), 12000); await pausa(450); await foto('schede');
  const T = await ev("JSON.parse(JSON.stringify(window.__tempi))"), info = await ev("oscarCorsia.info()");
  const frase = (w) => T.frasi.findLast((f) => f.s.includes(w)), scheda = (id) => T.schede.findLast((x) => x.id.startsWith(id));
  const quota = (f, w) => f.s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').indexOf(w) / f.s.length;
  // «Museo d'Orsay»: il nome comincia da «Museo», ed è lì che l'HUD lo fa comparire
  const scarti = [['a1', 'Louvre', 'louvre'], ['a2', 'Orsay', 'museo']].map(([id, w, n]) => { const f = frase(w), x = scheda(id); return f && x ? Math.round(x.mostrata - (f.partita + quota(f, n) * f.durata * 1000)) : null; });
  controlla(scarti.every((d) => d !== null && d >= -30 && d <= 80), 'ogni scheda compare quando la sua frase arriva al nome (entro −30/+80 ms)', `scarti ${scarti.join(', ')} ms`);
  const prima = T.frasi.findLast((f) => f.s === 'Guardo subito.'), meteo = T.frasi.find((f) => f.s.startsWith('Domani a Torino'));
  const buchi = ['Louvre', 'Orsay'].map((w) => { const f = frase(w), i = T.frasi.indexOf(f), p = T.frasi[i - 1]; return Math.round(f.partita - (p.partita + p.durata * 1000)); });
  controlla(prima.partita - prima.ricevuta < 150 && buchi.every((b) => b < 60), 'la voce non aspetta le schede: prima frase subito, nessun buco fra le frasi',
    `prima frase ${Math.round(prima.partita - prima.ricevuta)} ms (senza schede, la meteo: ${meteo ? Math.round(meteo.partita - meteo.ricevuta) : '?'} ms); fra le frasi ${buchi.join(', ')} ms`);
  controlla(info.schede.length === 2 && info.schede[0].stato === 'grande' && info.schede[0].nome === "Museo d'Orsay" && info.schede[1].stato === 'riga' && info.schede[1].foto,
    'la nuova è grande, la precedente ridotta a una riga e con la sua foto', JSON.stringify(info.schede));
  // con l'ologramma aperto le schede arrivano e non lo chiudono
  await ev("oscarOlogramma({ aperto: true, versione: 1 }); true"); await pausa(300);
  await ev("oscarAsk('ancora i musei di Parigi'); true");
  await attendi(() => ev("oscarCorsia.info().schede.length >= 2"), 12000);
  controlla(await ev("window.__misure.ologramma === true && document.body.classList.contains('olo')"), "le schede non chiudono l'ologramma");
  await ev("oscarOlogramma({ aperto: false, versione: 2 }); true");
  await attendi(async () => (await modo()) === 'idle', 12000); await pausa(500);
  // La sua voce dalle casse: il riconoscitore, mentre la voce va avanti, trascrive tutto il discorso dall'inizio, e storpia
  // («fermato» → «fermati»). Fino al 27/11 il filtro ricordava 4 frasi per 6 s: O.S.C.A.R. che citava «basta» si fermava da solo
  await ev("oscarAsk('perché ti sei fermato?'); true");
  await attendi(() => ev("window.__tempi.frasi.some((f) => f.s.startsWith('Per esempio'))"), 20000); await pausa(300);
  await ev("oscarParziale('mi sono fermato perché mi hai detto aspetta mi basta così il riconoscitore aveva scritto non mi basta adesso ti racconto'); true"); await pausa(150);
  const eco1 = await modo();
  await ev("oscarParziale('mi sono fermati perché mi hai detto'); true"); await pausa(150);
  const eco2 = await modo();
  const primaStop = ultimoCorpo;
  await ev("oscarParziale('stop'); true"); await pausa(300);
  const vero = await modo();
  await ev("oscarParziale(''); oscarSente('stop'); true"); await pausa(1200);
  const dopo = await modo();
  controlla(eco1 === 'speaking' && eco2 === 'speaking' && vero === 'listening' && dopo === 'idle' && ultimoCorpo === primaStop,
    "la sua voce che dice «aspetta» e «basta», anche di frasi vecchie o storpiata, non lo ferma; «stop» lo fa tacere subito, e finita la frase si ferma senza farne una domanda",
    `dopo l'eco ${eco1}, dopo «fermati» ${eco2}, durante «stop» ${vero}, dopo ${dopo}${ultimoCorpo !== primaStop ? `, chiesto «${ultimoCorpo.text}»` : ''}`);
  await attendi(async () => (await modo()) === 'idle', 12000); await pausa(800);
  // Le interruzioni (richiesta di Tony del 28/11): Tony parla sopra la voce, O.S.C.A.R. tace, lo lascia finire e gli risponde
  // sapendo dove era arrivato. La frase che stava suonando si legge da __tempi (partita, durata)
  await ev("oscarAsk('raccontami del colosseo'); true");
  await attendi(() => ev("window.__tempi.frasi.some((f) => f.s.startsWith('Poteva') && f.partita)"), 8000); await pausa(600);
  await ev("oscarParziale('no aspetta dimmi quanto costa il biglietto'); true"); await pausa(200);
  const tace = await modo(), cutAt = await ev("window.__tempi.frasi.findLast((f) => f.partita).s");
  await ev("oscarParziale(''); oscarSente('no aspetta dimmi quanto costa il biglietto'); true");
  await attendi(() => ultimoCorpo.why === 'interruzione', 3000, 50);
  controlla(tace === 'listening' && ultimoCorpo.why === 'interruzione' && ultimoCorpo.interrotto === COLOSSEO.indexOf(cutAt) && ultimoCorpo.text === 'no aspetta dimmi quanto costa il biglietto',
    'parlandogli sopra tace subito, aspetta la frase intera e la manda come interruzione, col numero della frase che stava dicendo',
    `modo ${tace}; tagliata «${cutAt}» (n. ${COLOSSEO.indexOf(cutAt)}); chiesto ${JSON.stringify(ultimoCorpo)}`);
  await attendi(async () => (await modo()) === 'speaking', 6000); await attendi(async () => (await modo()) === 'idle', 12000); await pausa(800);
  // La TV che parla sopra: il cervello risponde [ignora] e O.S.C.A.R. ridice la frase interrotta e il resto
  await ev("oscarAsk('ancora il colosseo'); true");
  await attendi(() => ev("window.__tempi.frasi.some((f) => f.s.startsWith('Aveva') && f.partita)"), 10000); await pausa(500);
  const n0 = await ev('window.__tempi.frasi.length'), taglio = await ev("window.__tempi.frasi.findLast((f) => f.partita).s");
  await ev("oscarParziale('e adesso la pubblicità'); true"); await pausa(150);
  await ev("oscarParziale(''); oscarSente('e adesso la pubblicità'); true");
  await attendi(() => ev(`window.__tempi.frasi.slice(${n0}).some((f) => f.s === ${JSON.stringify(COLOSSEO[5])} && f.partita)`), 20000);
  const ridette = await ev(`window.__tempi.frasi.slice(${n0}).filter((f) => f.partita).map((f) => f.s)`);
  controlla(ultimoCorpo.why === 'interruzione' && ridette[0] === taglio && ridette.at(-1) === COLOSSEO[5] && ridette.length === 6 - COLOSSEO.indexOf(taglio),
    "se l'interruzione era la TV ([ignora]), riprende dalla frase interrotta e dice il resto", `tagliata «${taglio}»; poi ${ridette.length} frasi: ${ridette.map((f) => f.slice(0, 14)).join(' | ')}`);
  await attendi(async () => (await modo()) === 'idle', 15000); await pausa(800);
  // A metà frase («…un ristorante che»): aspetta, fa «mh-mh» e unisce il resto
  const mh0 = await ev('window.__tempi.mhmh || 0'), primaMeta = ultimoCorpo;
  await ev("oscarSente('oscar cercami un ristorante che'); true"); await pausa(1700);
  const mhDopo = await ev('window.__tempi.mhmh || 0'), chiestoPrima = ultimoCorpo !== primaMeta;
  await ev("oscarSente('faccia pesce'); true");
  await attendi(() => ultimoCorpo.text === 'cercami un ristorante che faccia pesce', 3000, 50);
  controlla(!chiestoPrima && mhDopo === mh0 + 1 && ultimoCorpo.text === 'cercami un ristorante che faccia pesce' && ultimoCorpo.why === 'nome',
    'una frase rimasta a metà aspetta, con un «mh-mh», e la domanda parte intera', `dopo 1,7 s ${chiestoPrima ? 'già chiesta' : 'non ancora chiesta'}, mh-mh ${mhDopo - mh0}; chiesto ${JSON.stringify(ultimoCorpo)}`);
  await attendi(async () => (await modo()) === 'idle', 12000); await pausa(800);
  // Tony riprende a parlare mentre O.S.C.A.R. pensa e non ha ancora detto niente: la domanda riparte con la frase intera
  await ev("oscarSente('oscar cercami un ristorante'); true");
  await attendi(() => ultimoCorpo.text === 'cercami un ristorante', 3000, 50); await pausa(600);
  const pensa = await modo();
  await ev("oscarParziale('vicino al duomo'); true"); await pausa(150);
  await ev("oscarParziale(''); oscarSente('vicino al duomo'); true");
  await attendi(() => ultimoCorpo.text === 'cercami un ristorante vicino al duomo', 3000, 50);
  controlla(pensa === 'thinking' && ultimoCorpo.text === 'cercami un ristorante vicino al duomo' && ultimoCorpo.why === 'nome',
    'se Tony continua la frase mentre O.S.C.A.R. pensa, la domanda riparte intera', `modo ${pensa}; chiesto ${JSON.stringify(ultimoCorpo)}`);
  await attendi(async () => (await modo()) === 'idle', 12000); await pausa(800);
  // Il browser a schermo intero (30/11): fluidità dell'entrata, col criterio del report (nessun fotogramma oltre 50 ms)
  await ev("window.__gapB = []; { let p = 0, t0 = 0; const f = (n) => { if (p) __gapB.push(n - p); p = n; if (n - (t0 ||= n) < 2500) requestAnimationFrame(f); }; requestAnimationFrame(f); } true");
  await ev("oscarAsk('apri il browser'); true");
  const navInfo = () => ev("oscarNav.info()");
  await attendi(async () => (await navInfo()).fase === 'regime', 3000, 20); await pausa(700); // niente foto qui: una foto ferma la pagina 0,35 s
  const nav1 = await navInfo();
  controlla(nav1.entrataMs !== null && Math.abs(nav1.entrataMs - 540) < 60, "la pagina entra col fronte d'onda in 0,54 s", `${nav1.entrataMs} ms`);
  controlla(Math.abs(nav1.nucleo.x - 110) < 3 && Math.abs(nav1.nucleo.y - (H - 80)) < 3 && Math.abs(nav1.nucleo.R - 76) < 4, "il nucleo va all'attracco in basso a sinistra, con l'anello esterno di 76 punti",
    `x ${nav1.nucleo.x.toFixed(1)}, y ${nav1.nucleo.y.toFixed(1)}, R ${nav1.nucleo.R.toFixed(1)}`);
  controlla(nav1.imgW > 0 && nav1.ultimoFot !== null && nav1.img.w > W * 0.9, 'la pagina arriva dallo screencast e riempie lo schermo', `${nav1.imgW} × ${nav1.imgH}, mostrata ${Math.round(nav1.img.w)} × ${Math.round(nav1.img.h)}`);
  const gapB = await ev("(() => { const g = __gapB.slice().sort((a, b) => b - a); return { n: g.length, max: +g[0].toFixed(1) }; })()");
  controlla(gapB.max < 50, "l'entrata del browser è fluida: nessun fotogramma oltre 50 ms", `${gapB.n} fotogrammi, il più lungo ${gapB.max} ms`);
  await attendi(async () => (await navInfo()).onde > 0, 4000, 20);
  const navClic = await navInfo(); await pausa(120); await foto('browser-clic');
  await pausa(500);
  const nav2 = await navInfo(), atteso = { x: nav2.img.x + BERSAGLI.data.x * nav2.img.w, y: nav2.img.y + BERSAGLI.data.y * nav2.img.h };
  controlla(Math.hypot(nav2.mirino.x - atteso.x, nav2.mirino.y - atteso.y) < 3 && nav2.mirino.a > 0.9 && navClic.verbo === 'CLICCO' && navClic.det === '· Data',
    'il mirino va dove la pagina dice che O.S.C.A.R. ha cliccato, e la riga dice cosa fa', `mirino ${nav2.mirino.x.toFixed(1)},${nav2.mirino.y.toFixed(1)} atteso ${atteso.x.toFixed(1)},${atteso.y.toFixed(1)}; «${navClic.verbo} ${navClic.det}»`);
  await attendi(async () => (await navInfo()).verbo === 'INDICO', 4000, 50); await pausa(900);
  const nav3 = await navInfo();
  controlla(nav3.ganci === 1 && nav3.filo, 'indicando il pulsante le staffe restano sul bersaglio, col filo dal nucleo al mirino', `staffe ${nav3.ganci}, filo ${nav3.filo}`);
  console.log(`misura  il browser costa ${nav3.costo?.media} ms di CPU a fotogramma (ultimi 240), al massimo ${nav3.costo?.max} ms`);
  await foto('browser');
  const fuiNav = await ev("[...document.querySelectorAll('.fui')].filter((e) => getComputedStyle(e).opacity !== '0').map((e) => e.id || e.className)");
  controlla(fuiNav.join() === 'p-registro', 'col browser dei pannelli resta solo il registro, sotto la pagina', fuiNav.join(', ') || 'nessuno');
  await tasto('c', 'KeyC', 67); await pausa(300); await foto('browser-colori-veri'); await tasto('c', 'KeyC', 67);
  await fetch(`${ORIGINE}/__schermo?on=0`);
  const perso = await attendi(async () => (await navInfo()).assente, 4000, 50);
  await pausa(2000); await foto('browser-assente');
  const spenta = (await navInfo()).luce;
  const testo = await ev("[getComputedStyle(document.querySelector('#screen .nav-assente')).display, document.querySelector('#screen .nav-eta').textContent]");
  await fetch(`${ORIGINE}/__schermo?on=1`);
  const tornato = await attendi(async () => !(await navInfo()).assente, 4000, 50);
  controlla(perso && testo[0] === 'flex' && /RICOLLEGO/.test(testo[1]) && spenta < 0.4 && tornato, 'senza screencast dice «segnale assente», la pagina si spegne come un fosforo e si ricollega da solo',
    `${testo[1]}; luce dopo 2 s ${spenta} (attesa 0,34); tornato ${!!tornato}`);
  // l'entrata fotografata: si richiude e si riapre (la foto ferma la pagina, per questo non sta nella misura di prima)
  await ev('oscarBrowser(false); true'); await pausa(900); await ev('oscarBrowser(true); true');
  await attendi(async () => (await navInfo()).R > 280, 2000, 5); await foto('browser-entrata');
  await attendi(async () => (await modo()) === 'idle', 12000);
  await tasto('Escape', 'Escape', 27); await pausa(800);
  // fluidità dell'entrata: gli intervalli fra i fotogrammi nei primi 2 s (criterio scritto prima del 27/11: nessuno oltre 50 ms)
  await ev("window.__gap = []; { let p = 0; const f = (n) => { if (p) __gap.push(n - p); if (p && n - p > 20) (window.__lunghi ||= []).push([Math.round(p - window.__gap0), Math.round(n - p)]); p = n; if (n - (window.__gap0 ||= n) < 2000) requestAnimationFrame(f); }; requestAnimationFrame(f); } true");
  await ev(`oscarReport({ titolo: 'Realtà virtuale nel 2026', blocchi: [
    { tipo: 'testo', titolo: 'Il mercato', testo: 'Le spedizioni di visori sono cresciute del 12% rispetto al 2025, trainate dai modelli leggeri.', fonte: 'IDC' },
    { tipo: 'dato', titolo: 'Visori venduti', valore: '9,4 mln', testo: 'Nel mondo, primi tre trimestri.', fonte: 'IDC' },
    { tipo: 'grafico', titolo: 'Quote', valori: [{ etichetta: 'Meta', valore: 62 }, { etichetta: 'Apple', valore: 14 }, { etichetta: 'Sony', valore: 9 }, { etichetta: 'Altri', valore: 15 }], unita: '%', testo: 'Quote di mercato.', fonte: 'IDC' },
    { tipo: 'testo', titolo: 'Cosa cambia', testo: 'Lenti pancake e schermi micro-OLED riducono peso e calore.', fonte: 'Wikipedia' },
    { tipo: 'dato', titolo: 'Peso medio', valore: '410 g', testo: 'Contro i 520 g del 2023.' },
    { tipo: 'testo', titolo: 'Limiti', testo: 'Batteria e prezzo restano i freni principali.' } ] }); true`);
  await pausa(3000); await foto('report');
  const fuiReport = await ev("[...document.querySelectorAll('.fui')].filter((e) => getComputedStyle(e).opacity !== '0').map((e) => e.id || e.className)");
  controlla(fuiReport.length === 0, 'col report i pannelli e il nastro del tempo si spengono', fuiReport.join(', ') || 'tutti spenti');
  const gap = await ev("(() => { const g = window.__gap.slice().sort((a, b) => b - a); return { n: g.length, max: +g[0].toFixed(1), oltre34: g.filter((x) => x > 34).length, p99: +g[Math.floor(g.length * 0.01)].toFixed(1) }; })()");
  controlla(gap.max < 50, "l'entrata del report è fluida: nessun fotogramma oltre 50 ms", `${gap.n} fotogrammi, il più lungo ${gap.max} ms, ${gap.oltre34} oltre 34 ms; oltre 20 ms (da quando, quanto): ${JSON.stringify(await ev('window.__lunghi || []'))}`);
  // fino al 27/11 le schede «dato» prendevano la classe delle scritte attorno al nucleo, che col report si spengono: non si vedevano mai
  const dati = await ev(`[...document.querySelectorAll('#report .card.dato')].map((c) => { const s = getComputedStyle(c); return [s.opacity, s.position, c.textContent.includes('9,4 mln') || c.textContent.includes('410 g')].join(' '); })`);
  controlla(dati.length === 2 && dati.every((d) => d === '1 relative true'), 'nel report le schede «dato» si vedono, al loro posto nella griglia', dati.join(' | '));
  await ev("oscarParziale('oscar chiudi il report'); true"); await pausa(600); await foto('report-ascolto');
  await ev("oscarParziale(''); true");
  await tasto('Escape', 'Escape', 27); await pausa(1200);
  // La ricerca sui pezzi: gli eventi «web» come etichetta piccola. Poi l'ologramma, che dal 22/11 si vede in Blender:
  // l'HUD accende le mani e smette di disegnare, la scheda dei pezzi sta in Blender, Esc lo chiude anche nel server
  if (!SOLO || SOLO.has('ricerca-web')) {
    await ev("oscarAsk('fammi la scheda del portatile'); true");
    const piccola = await attendi(() => ev("(() => { const e = document.getElementById('small'); return e.classList.contains('on') && e.textContent === 'LEGGO · IFIXIT.COM' ? e.textContent : ''; })()"), 4000, 50);
    controlla(piccola === 'LEGGO · IFIXIT.COM', "l'evento «web» di una pagina compare come etichetta piccola, col solo nome del sito", piccola || await ev("document.getElementById('small').textContent"));
    controlla(await ev("!document.body.classList.contains('browsing')"), 'una ricerca senza browser non apre il pannello del browser');
    await foto('ricerca-web');
    const olo = await attendi(() => ev("document.body.classList.contains('olo')"), 8000);
    const f0 = await ev('window.__misure.fotogrammi'); await pausa(1000);
    controlla(olo && !(await ev("document.querySelector('.holo-card') !== null")) && (await ev('window.__misure.ologramma')),
      "con l'ologramma aperto l'HUD lascia il posto a Blender: niente scheda nell'HUD, e la misura lo sa");
    await attendi(async () => (await modo()) === 'idle', 12000);
    await tasto('Escape', 'Escape', 27); await pausa(1500);
    controlla(OLO.stato().aperto === false && !(await ev("document.body.classList.contains('olo')")), "Esc chiude l'ologramma anche nello stato del server finto", `fotogrammi contati ${f0}`);
  }
  await fetch(`${ORIGINE}/__guasto?on=1`); await pausa(11500); await foto('server-perso'); await fetch(`${ORIGINE}/__guasto?on=0`);
  const fuori = [...host].filter((h) => h !== `localhost:${PORTA}`);
  console.log(`altri siti chiesti: ${fuori.length ? fuori.join(', ') : 'nessuno'}`);
} catch (e) {
  codice = 1; console.error('ERRORE', String(e?.stack || e).split('\n').slice(0, 3).join(' | '));
} finally {
  if (eccezioni.length || errori.length) { console.log('CONSOLE:', [...eccezioni, ...errori].slice(0, 6).join('\n  ')); codice = 1; }
  else console.log('console pulita');
  try { ws?.close(); } catch {}
  chrome.kill('SIGTERM');
  await attendi(() => chrome.exitCode !== null || chrome.signalCode !== null, 4000);
  if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill('SIGKILL');
  server.closeAllConnections?.();
  await new Promise((ok) => server.close(ok));
  clearTimeout(guardia);
  await pausa(300);
  fs.rmSync(LAVORO, { recursive: true, force: true });
  const porte = await new Promise((ok) => execFile('/usr/sbin/lsof', ['-nP', `-iTCP:${PORTA}`, `-iTCP:${CDP}`, '-sTCP:LISTEN', '-t'], (e, out) => ok((out || '').trim())));
  if (porte) { console.error(`porte ancora aperte: ${porte}`); codice = 1; }
  console.log(`${fatte.length} foto in ${USCITA}; controlli: ${controlli - falliti} PASS, ${falliti} FAIL`);
  process.exit(codice);
}
