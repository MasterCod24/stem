// correzioni.mjs — parlargli mentre lavora (30/12), dentro brain.mjs: la correzione entra nel lavoro in corso, si ferma solo quello che
// si può fermare, e uno stop ferma anche le correzioni in coda. Un claude finto coi comportamenti veri della 2.1.310, misurati
// il 30/12: coda fino alla fine dello strumento, replay con l'uuid, coda che riparte da sola dopo un'interruzione se non la si
// annulla. Circa 5 s, senza modello né rete. Col cervello vero: prove/correzioni-cervello.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createBrain } from '../brain.mjs';

const CLI = `#!${process.execPath}
const fs = require('fs'), out = (o) => process.stdout.write(JSON.stringify({ session_id: 's', ...o }) + '\\n'), nota = (s) => fs.appendFileSync('diario', s + '\\n');
const ev = (type, e) => out({ type: 'stream_event', event: { type, ...e } }), testo = (s) => ev('content_block_delta', { delta: { type: 'text_delta', text: s } });
let coda = [], occupato = false, tempi = [];
const poi = (ms, f) => tempi.push(setTimeout(f, ms));
const fine = () => { out({ type: 'result', is_error: false }); occupato = false; tempi = []; prossimo(); };
const strumento = (name, ms, dopo) => { out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name, input: {} }] } });
  poi(ms, () => { nota('strumento finito'); out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't' }] } }); const lette = coda.splice(0); for (const m of lette) replay(m); ev('message_start', { message: {} }); dopo(lette); }); };
const replay = (m) => { nota('letto ' + m.message.content.replace(/\\n/g, ' ')); out({ type: 'user', isReplay: true, uuid: m.uuid, message: m.message }); };
function prossimo() { if (occupato || !coda.length) return; occupato = true; const m = coda.shift(); replay(m); ev('message_start', { message: {} }); const t = m.message.content;
  if (/^(cerca|clicca)/.test(t)) { testo('Vado. '); ev('content_block_stop'); strumento(t === 'cerca' ? 'WebSearch' : 'mcp__mac__clic', 300, (lette) => { testo(lette.length ? 'Corretto: ' + lette.length + '. ' : 'Trovato. '); ev('content_block_stop'); fine(); }); }
  else if (/^scrivi/.test(t)) { testo('Prima frase intera. Seconda a me'); poi(400, () => { testo('ta. '); ev('content_block_stop'); fine(); }); }
  else if (/^pensa/.test(t)) poi(400, () => { testo('Pensato. '); fine(); });
  else { testo('Risposta a ' + t.slice(0, 30) + '. '); ev('content_block_stop'); fine(); } }
require('readline').createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l);
  if (m.type === 'user') { coda.push(m); return prossimo(); }
  const r = m.request; nota('controllo ' + r.subtype);
  if (r.subtype === 'cancel_async_message') coda = coda.filter((x) => x.uuid !== r.message_uuid);
  if (r.subtype === 'interrupt' && occupato) { tempi.forEach(clearTimeout); tempi = []; out({ type: 'result', subtype: 'error_during_execution', is_error: true }); occupato = false; prossimo(); } });`;

function avvia(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'oscar-corr-')), vecchio = process.env.PATH, eventi = [];
  fs.writeFileSync(path.join(cwd, 'claude'), CLI, { mode: 0o755 });
  fs.writeFileSync(path.join(cwd, 'diario'), '');
  process.env.PATH = cwd + path.delimiter + vecchio;
  const brain = createBrain({ cwd, args: [], sessionFile: path.join(cwd, 's.json') });
  t.after(() => { brain.kill(); process.env.PATH = vecchio; fs.rmSync(cwd, { recursive: true, force: true }); });
  return { brain, eventi, chiedi: (x) => brain.ask(x, (e) => eventi.push(e)), dette: () => eventi.filter((e) => e.t === 'say').map((e) => e.s), diario: () => fs.readFileSync(path.join(cwd, 'diario'), 'utf8').split('\n').filter(Boolean) };
}
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
async function fino(f) { for (let i = 0; i < 200 && !f(); i++) await pausa(10); assert.ok(f(), 'mai successo'); }

test('mentre cerca, col nome: la ricerca si tronca e riparte dalla correzione', async (t) => {
  const { brain, eventi, chiedi, dette, diario } = avvia(t), r = chiedi('cerca');
  await fino(() => eventi.some((e) => e.t === 'web')); brain.correggi('di pesce'); await r;
  assert.deepEqual(dette(), ['Vado.', 'Risposta a di pesce.']);
  assert.deepEqual(diario(), ['letto cerca', 'controllo interrupt', 'letto di pesce']);
});
test('mentre cerca, senza nome: la ricerca finisce, poi legge la frase', async (t) => {
  const { brain, eventi, chiedi, dette, diario } = avvia(t), r = chiedi('cerca');
  await fino(() => eventi.some((e) => e.t === 'web')); brain.correggi('la TV', { subito: false }); await r;
  assert.deepEqual(dette(), ['Vado.', 'Corretto: 1.']);
  assert.deepEqual(diario(), ['letto cerca', 'strumento finito', 'letto la TV']);
});
test('mentre clicca: il clic finisce sempre, poi legge la correzione', async (t) => {
  const { brain, eventi, chiedi, dette, diario } = avvia(t), r = chiedi('clicca');
  await fino(() => eventi.some((e) => e.t === 'mac'));
  assert.equal(brain.correggi('di pesce'), true);
  assert.equal((await r).interrotto, false);
  assert.deepEqual(dette(), ['Vado.', 'Corretto: 1.']);
  assert.ok(eventi.findIndex((e) => e.t === 'corretta') < eventi.findIndex((e) => e.s === 'Corretto: 1.'));
  assert.ok(!diario().some((x) => x.startsWith('controllo')));
});
test('mentre pensa: si ferma e riparte dalla correzione, nella stessa risposta', async (t) => {
  const { brain, chiedi, dette, diario } = avvia(t), r = chiedi('pensa');
  await fino(() => diario().length); await pausa(50);
  brain.correggi('fallo rosso'); brain.correggi('e grande'); // due in fila mentre si ferma: un messaggio solo
  assert.equal((await r).interrotto, false);
  assert.deepEqual(dette(), ['Risposta a fallo rosso e grande.']);
  assert.deepEqual(diario(), ['letto pensa', 'controllo interrupt', 'letto fallo rosso e grande']);
});
test('mentre scrive, col nome: la frase a metà sparisce', async (t) => {
  const { brain, eventi, chiedi, dette } = avvia(t), r = chiedi('scrivi');
  await fino(() => eventi.some((e) => e.t === 'say')); brain.correggi('anzi no'); await r;
  assert.deepEqual(dette(), ['Prima frase intera.', 'Risposta a anzi no.']);
});
test('mentre scrive, senza nome: la risposta finisce, poi legge la frase', async (t) => {
  const { brain, eventi, chiedi, dette, diario } = avvia(t), r = chiedi('scrivi');
  await fino(() => eventi.some((e) => e.t === 'say')); brain.correggi('la TV', { subito: false }); await r;
  assert.deepEqual(dette(), ['Prima frase intera.', 'Seconda a meta.', 'Risposta a la TV.']);
  assert.ok(!diario().includes('controllo interrupt'));
});
test('«fermati» dopo una correzione: non riparte da sola', async (t) => {
  const { brain, eventi, chiedi, diario } = avvia(t), r = chiedi('clicca');
  await fino(() => eventi.some((e) => e.t === 'mac')); brain.correggi('di pesce'); brain.stop();
  assert.equal((await r).interrotto, true); await pausa(500);
  assert.deepEqual(diario(), ['letto clicca', 'controllo cancel_async_message', 'controllo interrupt']);
  assert.equal(brain.busy, false);
});
test('«fermati» mentre si sta fermando per una correzione: la correzione non parte', async (t) => {
  const { brain, chiedi, diario } = avvia(t), r = chiedi('pensa');
  await fino(() => diario().length); brain.correggi('fallo rosso'); brain.stop();
  assert.equal((await r).interrotto, true); await pausa(200);
  assert.deepEqual(diario(), ['letto pensa', 'controllo interrupt']);
});
test('fermo: non c\'è niente da correggere', async (t) => {
  const { brain, chiedi } = avvia(t);
  assert.equal(brain.correggi('x'), false); await chiedi('ciao'); assert.equal(brain.correggi('x'), false);
});
