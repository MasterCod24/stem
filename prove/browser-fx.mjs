// browser-fx.mjs — browser-fx.js in una pagina vera: dice al server dove O.S.C.A.R. muove il mouse, clicca e scrive?
// Chrome headless, la stessa sessione CDP del server (Runtime.addBinding «__oscarFx» + Runtime.enable), lo script iniettato
// come fa Playwright, il mouse e i tasti mandati come li manda Playwright (Input.dispatch*). Circa 5 s, porte 4611 e 9611.
//   node prove/browser-fx.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CDP = 9611, PROFILO = fs.mkdtempSync(path.join(os.tmpdir(), 'prova-fx-'));
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--user-data-dir=${PROFILO}`, `--remote-debugging-port=${CDP}`,
  '--window-size=1440,752', 'about:blank'], { stdio: 'ignore' });
let ok = 0, ko = 0;
const esito = (c, n, d = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${d ? '  —  ' + d : ''}`); c ? ok++ : ko++; };
const PAGINA = `<!doctype html><body style="margin:0;font:16px Arial"><div style="padding:100px 200px">
<button id="b" style="width:200px;height:50px"><span>Conferma</span></button><br><br><input id="i" style="width:300px;height:40px">
<br><br><a id="a" href="/arrivato">un link</a></div></body>`;
const server = http.createServer((q, r) => r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(q.url === '/arrivato' ? '<title>arrivato</title>' : PAGINA)).listen(4611, '127.0.0.1');
try {
  let info;
  for (let i = 0; i < 40 && !info; i++) { await pausa(250); try { info = await (await fetch(`http://127.0.0.1:${CDP}/json/version`)).json(); } catch {} }
  const ws = new WebSocket(info.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  let id = 0, session = null; const attese = new Map(), segnali = [];
  const send = (method, params = {}) => new Promise((r) => { const n = ++id; attese.set(n, r); ws.send(JSON.stringify({ id: n, method, params, ...(session && { sessionId: session }) })); });
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) attese.get(m.id)?.(m.result); if (m.method === 'Runtime.bindingCalled' && m.params.name === '__oscarFx') segnali.push(JSON.parse(m.params.payload)); };
  const pagina = (await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json()).find((t) => t.type === 'page');
  session = (await send('Target.attachToTarget', { targetId: pagina.id, flatten: true })).sessionId;
  await send('Page.enable');
  await send('Runtime.addBinding', { name: '__oscarFx' }); await send('Runtime.enable'); // come startScreencast in server.mjs
  await send('Page.addScriptToEvaluateOnNewDocument', { source: fs.readFileSync(path.join(REPO, 'browser-fx.js'), 'utf8') }); // come --init-script
  await send('Page.navigate', { url: 'http://127.0.0.1:4611/' }); await pausa(600);
  const valuta = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true })).result.value;
  const rett = await valuta("Object.fromEntries(['b', 'i', 'a'].map((k) => { const r = document.getElementById(k).getBoundingClientRect(); return [k, [r.left, r.top, r.width, r.height]]; }))");
  const [W, H] = await valuta('[innerWidth, innerHeight]');
  const clic = async (x, y) => { // come Playwright: un movimento, poi giù e su
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  };
  const b = rett.b; await clic(b[0] + 20, b[1] + 25); await pausa(200); // sul testo dentro il pulsante
  const s1 = segnali.find((s) => s.tipo === 'clic'), m1 = segnali.find((s) => s.tipo === 'muovi');
  esito(m1 && s1 && Math.abs(s1.x - (b[0] + 20) / W) < 0.001 && Math.abs(s1.y - (b[1] + 25) / H) < 0.001 && s1.px === Math.round(b[0] + 20),
    'il clic arriva al server, in frazioni della finestra e in punti della pagina', JSON.stringify(s1));
  esito(s1 && Math.abs(s1.bx - b[0] / W) < 0.001 && Math.abs(s1.bw - b[2] / W) < 0.001 && Math.abs(s1.bh - b[3] / H) < 0.001,
    'il bersaglio è il pulsante intero, non il testo dentro', s1 && `bw ${s1.bw} atteso ${(b[2] / W).toFixed(4)}`);
  const i = rett.i; await clic(i[0] + 10, i[1] + 10); await pausa(100); segnali.length = 0;
  await send('Input.insertText', { text: 'x' }); await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', text: 'a' }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a' }); await pausa(100);
  esito(segnali.some((s) => s.tipo === 'tasto'), 'un tasto arriva come «tasto»', JSON.stringify(segnali));
  const a = rett.a; segnali.length = 0; const t0 = Date.now(); await clic(a[0] + 5, a[1] + 5);
  let titolo = ''; for (let k = 0; k < 30 && titolo !== 'arrivato'; k++) { await pausa(50); titolo = await valuta('document.title').catch(() => ''); }
  esito(titolo === 'arrivato' && Date.now() - t0 >= 300 && segnali.some((s) => s.tipo === 'clic'), 'un link cliccato si apre lo stesso, 0,3 s dopo il clic, e il clic arriva prima', `${Date.now() - t0} ms, titolo «${titolo}»`);
  ws.close();
} finally {
  chrome.kill('SIGTERM'); server.close(); await pausa(500);
  fs.rmSync(PROFILO, { recursive: true, force: true });
  console.log(`${ok} passati, ${ko} falliti`);
  process.exitCode = ko ? 1 : 0;
}
