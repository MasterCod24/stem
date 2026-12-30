// facce.mjs — il server vero che tiene accesa una faccia per volta: l'icona di casa, l'HUD a richiesta, e il ritorno. In più:
// Google si apre solo quando Playwright lo usa davvero, e il report si rifiuta con l'HUD chiuso. Circa 60 s.
// Finti: il cervello (bin/claude), l'icona e la finestra dell'HUD, che chiedono solo /api/status. Veri: server, Playwright e un
// Chrome headless per Google. Niente microfono e niente finestre. Porte 4461, 8961 e 9361.
//   node prove/facce.mjs
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url))), PORTA = 4461, PW = 8961, CDP = 9361, BASE = `http://127.0.0.1:${PORTA}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oscar-facce-')), bin = path.join(tmp, 'bin'), diario = path.join(tmp, 'diario.txt');
fs.mkdirSync(bin); fs.mkdirSync(path.join(tmp, 'cervello', 'Documents'), { recursive: true }); fs.writeFileSync(diario, '');
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
let buone = 0, male = 0;
const prova = (nome, ok, extra = '') => { ok ? buone++ : male++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${nome}${extra ? `  (${extra})` : ''}`); return ok; };
const attendi = async (fn, ms = 6000) => { const f = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > f) return v; await pausa(100); } };
const scrivi = (n, s) => fs.writeFileSync(path.join(bin, n), `#!${process.execPath}\n${s}`, { mode: 0o755 });
const segna = `const fs = require('fs'); const segna = (x) => fs.appendFileSync(${JSON.stringify(diario)}, x + '\\n');`;

// Il cervello finto: risponde in stream-json, coi segnali che gli si chiedono
scrivi('claude', `${segna}
const out = (o) => console.log(JSON.stringify({ session_id: 's', ...o }));
let resto = '';
process.stdin.on('data', (d) => { resto += d; let i; while ((i = resto.indexOf('\\n')) >= 0) { const o = JSON.parse(resto.slice(0, i)); resto = resto.slice(i + 1);
  if (o.type !== 'user') { if (o.request?.subtype === 'interrupt') out({ type: 'result' }); continue; }
  if (/\\[in corsa/.test(o.message.content)) out({ type: 'user', isReplay: true, uuid: o.uuid, message: o.message });
  const t = o.message.content; segna('MESSAGGIO ' + t.replace(/\\n/g, ' ⏎ '));
  if (/lavoro lungo/.test(t)) { out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'l', name: 'WebSearch', input: {} }] } }); continue; }
  const testo = /apri lud/i.test(t) ? 'Eccolo. [[hud]]' : /torna piccolo/.test(t) ? 'Torno piccolo. [[icona]]' : /mostrami/.test(t) ? '[[mostra]] Guarda. [[vedi: Louvre | museo]]' : 'Sono le otto. E piove.';
  out({ type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 10 } } } });
  for (const p of testo.match(/.{1,5}/gs)) out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: p } } });
  out({ type: 'stream_event', event: { type: 'content_block_stop' } }); out({ type: 'result' }); } });`);
const batte = (chi) => `setInterval(() => fetch('${BASE}/api/status?${chi}').catch(() => {}), 1000); fetch('${BASE}/api/status?${chi}').catch(() => {});`;
scrivi('icona', `${segna} segna('ICONA accesa ' + process.pid); process.on('SIGTERM', () => { segna('ICONA spenta'); process.exit(143); });
  process.on('SIGUSR2', () => process.exit(0)); process.on('SIGHUP', () => process.exit(9)); process.stdin.resume(); process.stdin.on('end', () => process.exit(0)); ${batte('icona=1&ear=acceso&mode=attesa&mic=0.01')}`);
scrivi('chrome', `${segna} const a = process.argv.slice(2);
if (a.some((x) => x.startsWith('--app='))) { segna('HUD aperto ' + process.pid); process.on('SIGTERM', () => { segna('HUD chiuso'); process.exit(0); }); ${batte('hud=1&ear=on&lock=true&mode=idle&mic=0.01')} }
else { segna('GOOGLE aperto'); const c = require('child_process').spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', ...a.filter((x) => !x.startsWith('--user-data-dir')), '--user-data-dir=${path.join(tmp, 'chrome')}'], { stdio: 'ignore' }); c.on('exit', () => process.exit(0)); }`);

const letto = () => fs.readFileSync(diario, 'utf8'), conta = (x) => letto().split('\n').filter((l) => l.startsWith(x)).length;
const pid = (x) => Number(letto().split('\n').filter((l) => l.startsWith(x)).at(-1)?.split(' ').at(-1));
const vivo = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };
const post = (via, corpo) => fetch(BASE + via, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
const chiedi = async (text, faccia) => (await (await post('/api/ask', { text, why: 'nome', ...(faccia && { faccia }) })).text()).trim().split('\n').map((l) => JSON.parse(l));
const stato = () => fetch(BASE + '/api/status').then((r) => r.json()).catch(() => null);

const uscita = fs.openSync(path.join(tmp, 'server.log'), 'w');
const server = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, stdio: ['ignore', uscita, uscita], env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, OSCAR_CERVELLO: path.join(tmp, 'cervello'),
  OSCAR_PORT: PORTA, OSCAR_BROWSER_PORT: PW, OSCAR_CDP_PORT: CDP, OSCAR_CHROME: path.join(bin, 'chrome'), OSCAR_ICONA: path.join(bin, 'icona'), OSCAR_NO_OPEN: '', OSCAR_APP: '', OSCAR_FACCIA: '', ELEVENLABS_API_KEY: '' } });
try {
  await attendi(stato, 15000);
  prova('all\'avvio parte l\'icona, non l\'HUD né Google', await attendi(() => conta('ICONA accesa') === 1) && !conta('HUD') && !conta('GOOGLE') && (await stato()).faccia === 'icona');
  let e = await chiedi('che ore sono?', 'icona');
  prova('all\'icona arriva il testo a pezzetti, senza frasi da dire', e.filter((x) => x.t === 'testo').length > 3 && !e.some((x) => x.t === 'say') && e.filter((x) => x.t === 'testo').map((x) => x.s).join('').trim() === 'Sono le otto. E piove.');
  prova('il cervello sa dove lo legge Tony', /\[schermo: icona\]/.test(letto()));
  prova('una domanda semplice non apre Google', !conta('GOOGLE'));
  e = await chiedi('che ore sono?');
  prova('all\'HUD arrivano le frasi, senza pezzetti', e.some((x) => x.t === 'say') && !e.some((x) => x.t === 'testo') && /\[schermo: HUD\]/.test(letto()));
  e = await chiedi('mostrami il Louvre', 'icona');
  prova('con l\'icona niente schede, e «mostra» arriva', e.some((x) => x.t === 'show') && !e.some((x) => x.t === 'vedi'), JSON.stringify(e.find((x) => x.t === 'show')));

  // Parlargli mentre lavora: la correzione arriva al cervello dentro la stessa risposta
  prova('fermo: niente da correggere', (await post('/api/correggi', { text: 'x', why: 'nome' })).status === 409);
  const lunga = chiedi('un lavoro lungo', 'icona'); await attendi(() => /lavoro lungo/.test(letto())); await pausa(150);
  const strana = (await post('/api/correggi', { text: 'x', why: 'constructor' })).status, presa = (await post('/api/correggi', { text: 'anzi, più corto', why: 'lavoro' })).status;
  e = await lunga;
  prova('mentre lavora: la correzione entra nella stessa risposta', strana === 400 && presa === 204 && e.findIndex((x) => x.t === 'corretta') > e.findIndex((x) => x.t === 'web') && e.at(-1).t === 'done' && /\[in corsa: senza nome\] ⏎ anzi, più corto/.test(letto()));

  // Il report con l'HUD chiuso: il rifiuto è dello strumento, non solo della persona
  const mcp = spawn(process.execPath, [path.join(ROOT, 'mac', 'mac-mcp.mjs'), '--porta', String(PORTA)], { stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = ''; mcp.stdout.on('data', (d) => { buf += d; });
  const report = async (id) => { mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'mostra_report', arguments: { blocchi: [{ tipo: 'testo', testo: 'x' }] } } }) + '\n');
    return attendi(() => buf.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((x) => x.id === id)); };
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'prova', version: '1' } } }) + '\n');
  let r = await report(2);
  prova('con l\'HUD chiuso il report si rifiuta e dice cosa fare', r?.result?.isError && /HUD è chiuso/.test(r.result.content[0].text));

  // Playwright vero: la prima azione apre Google, da sola
  await attendi(async () => (await stato())?.browser, 25000);
  const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  const i = await fetch(`http://localhost:${PW}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'prova', version: '1' } } }) });
  h['mcp-session-id'] = i.headers.get('mcp-session-id'); await i.text();
  await (await fetch(`http://localhost:${PW}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) })).text();
  const naviga = async (id) => { const t0 = Date.now(), x = await (await fetch(`http://localhost:${PW}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'browser_navigate', arguments: { url: 'data:text/html,<title>Prova</title><h1>Ciao</h1>' } } }), signal: AbortSignal.timeout(40000) })).text(); return { x, s: (Date.now() - t0) / 1000 }; };
  const prima = conta('GOOGLE'); let n = await naviga(2);
  prova('la prima azione nel browser apre Google e funziona', prima === 0 && conta('GOOGLE') === 1 && /Prova|Ciao/.test(n.x) && !/isError":true/.test(n.x), `${n.s.toFixed(1)} s`);
  n = await naviga(3); prova('la seconda usa quello aperto', conta('GOOGLE') === 1 && !/isError":true/.test(n.x), `${n.s.toFixed(1)} s`);
  prova('un\'altra pagina web non può chiedere dove sta Chrome', (await fetch(BASE + '/cdp/json/version/', { headers: { 'sec-fetch-site': 'cross-site' } })).status === 403);

  // Icona → HUD → icona
  await chiedi('apri Lud', 'icona');
  prova('«apri l\'HUD»: l\'icona si spegne e si apre l\'HUD', await attendi(() => conta('HUD aperto') === 1 && conta('ICONA spenta') === 1, 12000) && (await stato()).faccia === 'hud');
  await pausa(1500); r = await report(3);
  prova('con l\'HUD aperto il report passa', /Report sullo schermo/.test(r?.result?.content?.[0]?.text || ''));
  await pausa(3000); prova('l\'icona non torna finché l\'HUD è aperto', conta('ICONA accesa') === 1);
  await chiedi('torna piccolo');
  prova('«torna all\'icona»: l\'HUD si chiude e torna lei', await attendi(() => conta('HUD chiuso') === 1 && conta('ICONA accesa') === 2) && (await stato()).faccia === 'icona');
  await post('/api/faccia', { quale: 'hud' }); await attendi(() => conta('HUD aperto') === 2, 16000);
  await pausa(1500); process.kill(pid('HUD aperto'), 'SIGKILL');
  prova('chiudi l\'HUD a mano: l\'icona torna da sola', await attendi(() => conta('ICONA accesa') === 3, 20000));

  process.kill(pid('ICONA accesa'), 'SIGHUP');
  prova('se l\'icona cade, il server la riaccende', await attendi(() => conta('ICONA accesa') === 4));
  process.kill(pid('ICONA accesa'), 'SIGUSR2'); await pausa(4000);
  prova('se la spegni tu, resta spenta', conta('ICONA accesa') === 4);
  await post('/api/hud', {});
  prova('e un doppio clic sull\'app la riaccende', await attendi(() => conta('ICONA accesa') === 5));
  const f = fs.readFileSync(path.join(tmp, 'cervello', 'facce.log'), 'utf8');
  prova('il conto della settimana: domande e aperture dell\'HUD, senza testo', (f.match(/domanda icona/g) || []).length === 4 && (f.match(/correzione/g) || []).length === 1 && (f.match(/apro l'HUD/g) || []).length === 2 && !/Louvre|ore/.test(f));
  mcp.kill();
  const ultima = pid('ICONA accesa'); server.kill('SIGKILL'); await pausa(1500);
  prova('morto il server di colpo, l\'icona non resta orfana', !vivo(ultima));
} finally {
  server.kill('SIGTERM'); await pausa(500);
  for (const p of [PORTA, PW, CDP]) try { for (const x of execFileSync('/usr/sbin/lsof', ['-nP', `-iTCP:${p}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).split('\n').filter(Boolean)) process.kill(Number(x), 'SIGTERM'); } catch {} // le porte di questa prova: roba sua
  await pausa(500);
  if (male) console.log(fs.readFileSync(path.join(tmp, 'server.log'), 'utf8').slice(-2500));
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
console.log(`${buone} su ${buone + male}`);
process.exit(male ? 1 : 0);
